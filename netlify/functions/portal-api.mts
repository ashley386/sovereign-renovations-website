// Client portal API. Every request is checked against Netlify Identity:
//  - admins (emails in PORTAL_ADMINS) can read and change any project
//  - clients can read their own project (minus anything internal) and change only the parts a client is allowed to change
// Project data lives in the Netlify Blobs store "portal", one entry per section: project/{id}/{section}.
// Uploaded files live in the store "portal-files": {project}/{fileId}.
import { getUser, getIdentityConfig } from "@netlify/identity"
import { getStore } from "@netlify/blobs"
import nodemailer from "nodemailer"
import type { Config, Context } from "@netlify/functions"
import { estimateForClient, partsShown } from "../lib/estimate-parts.mts"

// Sections a client may overwrite directly.
const CLIENT_WRITE = ["choices", "choiceDates", "upgrades", "clientDates", "clientFiles", "estimateRequests"]
// Sections a client may read (boards and contract are filtered first).
const CLIENT_READ = [...CLIENT_WRITE, "meta", "boards", "contract", "contractSignature", "messages", "dates", "visibility", "files", "invoices", "changeOrders", "estimate"]
// Sections an admin may overwrite directly. Signatures and messages only change through their own endpoints.
const ADMIN_WRITE = [...CLIENT_WRITE, "boards", "dates", "visibility", "files", "invoices", "contract", "changeOrders", "info", "todos", "messages", "projectStatus", "library", "libraryPending", "orders", "estimate", "contacts", "workCalendar"]

// Fingerprint of the private key Claude uses to send QuickBooks estimates into a job's Design & Estimate page (the key itself is not stored here;
// to replace it, generate a new key and put its SHA-256 here)
const CLAUDE_IMPORT_SHA256 = "25906db6abbe84a9b2fa1a8a35b7d16e2e822fd34f221ccf1f76a2240f0b8f50"
// Fingerprint of the private key Claude's hourly consult-notes check uses (reads consult recordings, adds summarized notes). Same rules as above.
const CONSULT_NOTES_SHA256 = "7e34b932ea9c04cc2499fd8dec5b38bf17716c5862aee44103475e51c9ee4c28"
const MAX_FILE = 5_500_000
// Reusable QuickBooks link for the standard $1,500 design deposit (bank transfer only). A lead page uses it when
// its deposit is $1,500 and no pay link was pasted for that lead.
const DEPOSIT_PAY_URL_1500 = "https://connect.intuit.com/portal/app/CommerceNetwork/view/scs-v1-e71d2ea2adc74a40ad1994cb96d7a62069ec6f8eb3444e1c8652912d35144ee92c27d43820e7436cbe7ddd5bacb465b0-1?locale=EN_US"
const depositOf = (page: any) => page.deposit === undefined || page.deposit === "" ? 1500 : Number(page.deposit) || 0
const payUrlOf = (page: any) => page.payUrl || (depositOf(page) === 1500 ? DEPOSIT_PAY_URL_1500 : "")

const store = () => getStore({ name: "portal", consistency: "strong" })
const files = () => getStore({ name: "portal-files", consistency: "strong" })
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } })
const clean = (s: string) => s.replace(/[^a-z0-9-]/gi, "").toLowerCase()
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

function admins(): string[] {
  return (Netlify.env.get("PORTAL_ADMINS") || "ashley@sovereign-renovations.com,greg@sovereign-renovations.com").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
}

// What a lead does on their page (visits and button clicks), for the Activity box: leadtrack/{lead id} = [{ at, kind }].
// Kept apart from the leads list so a click can never overwrite a signature or note being saved at the same moment.
const TRACK_KINDS = ["walk", "yes", "pay"]
// earlier: visit times saved on the lead before visits were logged one by one; carried over with the first logged visit.
async function trackLead(id: string, kind: string, at: string, earlier: string[] = []) {
  try {
    const seen = ((await store().get(`leadtrack/${id}`, { type: "json" })) || []) as { at: string; kind: string }[]
    if (!seen.some((t) => t.kind === "view")) for (const e of new Set(earlier.filter(Boolean))) seen.push({ at: e, kind: "view" })
    await store().setJSON(`leadtrack/${id}`, [...seen, { at, kind }].slice(-300))
  } catch (e) { console.error("lead activity not saved", e) } // never keep a lead from seeing their page
}

async function whoAmI() {
  const user = await getUser()
  if (!user || !user.email) return null
  const email = user.email.toLowerCase()
  if (admins().includes(email)) return { email, name: user.name || "", role: "admin" as const, project: null as string | null }
  const clients = ((await store().get("clients", { type: "json" })) || {}) as Record<string, { project: string; name?: string }>
  const c = clients[email]
  return { email, name: user.name || c?.name || "", role: c ? ("client" as const) : ("none" as const), project: c?.project || null }
}

type Opt = { id?: string; letter?: string; name?: string; details?: string; vendor?: string; link?: string; qty?: number; cost?: number; photo?: string; bg?: string }
type Board = { id: string; name?: string; group?: string; due?: string; limit?: number; range?: string; showRange?: boolean; addon?: boolean; many?: boolean; note?: string; status?: string; options?: Opt[] }

// What a client sees of a board: only boards that were sent, no costs or vendors; the product link and the amount over budget.
// Boards whose choice the client can no longer change: locked by Ashley, or ordered (unless she unlocked it).
function lockedBoards(boards: unknown, orders: any): Set<string> {
  const st = (orders && orders.items) || {}, out = new Set<string>()
  for (const b of (Array.isArray(boards) ? boards : []) as any[]) {
    if (!b) continue
    const isOrdered = (s: any) => s && (s.status === "ordered" || s.status === "received")
    // A "choose several" board has one order row per item (boardId:optionId); it locks once any of them is ordered.
    const ordered = isOrdered(st[b.id]) || Object.keys(st).some((k) => k.startsWith(b.id + ":") && isOrdered(st[k]))
    if (b.locked === true || (b.locked !== false && ordered)) out.add(b.id)
  }
  return out
}
// What the client picked on a board. Most boards are one choice, saved as the option's id (older saves: its position).
// "Choose several" boards (b.many) save { optionId: quantity }. Same rules as SRPicks in portal/project-nav.js.
function picksOf(b: Board, c: any): { o: Opt; qty: number }[] {
  const opts = b.options || []
  if (b.many && c && typeof c === "object") {
    return opts.filter((o) => Number(c[o.id as string]) > 0).map((o) => ({ o, qty: Math.min(999, Math.round(Number(c[o.id as string]))) || 1 }))
  }
  const o = opts.find((x) => x.id === c) || (typeof c === "number" ? opts[c] : undefined)
  return o ? [{ o, qty: Number(o.qty) || 1 }] : []
}
// How much the client's picks go over: everything picked on the board together against its allowance (no markup).
function overFor(b: Board, picks: { o: Opt; qty: number }[]): number {
  const total = picks.reduce((t, p) => t + (Number(p.o.cost) || 0) * p.qty, 0), limit = Number(b.limit) || 0
  return b.addon === true ? Math.round(total) : limit > 0 ? Math.max(0, Math.round(total - limit)) : 0
}
// The amount over on each "choose several" board, by board id. Clients never get our costs, so the server adds it up.
function manyOver(boards: unknown, choices: any): Record<string, number> {
  const out: Record<string, number> = {}
  for (const b of (Array.isArray(boards) ? boards : []) as Board[]) if (b && b.many && b.status === "sent") out[b.id] = overFor(b, picksOf(b, (choices || {})[b.id]))
  return out
}
function boardsForClient(boards: unknown, orders?: any, choices?: any): unknown[] {
  if (!Array.isArray(boards)) return []
  const locked = lockedBoards(boards, orders)
  // "Coming soon" sections go to the client by name and note only, so they know they're on the way.
  const soon = (boards as Board[]).filter((b) => b && b.status === "soon" && !(b as any).hidden)
    .map((b) => ({ id: b.id, name: b.name || "", group: b.group || "", note: b.note || "", soon: true, options: [] }))
  return (boards as Board[]).filter((b) => b && b.status === "sent").map((b) => ({
    id: b.id, name: b.name || "", group: b.group || "", due: b.due || "", note: b.note || "", locked: locked.has(b.id),
    range: b.showRange ? b.range || "" : "", addon: b.addon === true,
    ...(b.many ? { many: true, hasLimit: Number(b.limit) > 0, over: overFor(b, picksOf(b, (choices || {})[b.id])) } : {}),
    options: (b.options || []).map((o) => {
      // Item cost x qty compared straight to the allowance; the client sees "In budget" or the amount over.
      // The option's markup % is for Ashley and Greg only: it never reaches the client or their price tags.
      const price = (Number(o.cost) || 0) * (Number(o.qty) || 1)
      const limit = Number(b.limit) || 0
      // An add-on board (not in the original estimate) shows each option's full price.
      const over = b.addon === true ? Math.round(price) : limit > 0 ? Math.max(0, Math.round(price - limit)) : 0
      // The product link goes to the client too (web links only), so they can click the picture to see the item.
      const link = /^https?:\/\//i.test(String(o.link || "").trim()) ? String(o.link).trim() : ""
      const base = { id: o.id, letter: o.letter || "", name: o.name || "", details: o.details || "", photo: o.photo || "", bg: o.bg || "", link }
      // On a "choose several" board the allowance covers the whole board, so an item has no tag of its own
      // (an add-on item shows its price each, like other add-on boards).
      return b.many ? { ...base, qty: Number(o.qty) || 1, upgrade: b.addon === true ? Math.round(Number(o.cost) || 0) : 0 } : { ...base, upgrade: over }
    }),
  }) as unknown).concat(soon)
}

// Only public https web addresses (no IPs, localhost or internal names) for the photo-from-link reader.
function safeUrl(s: string): URL | null {
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null
  const h = u.hostname.toLowerCase()
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || /(^|\.)(localhost|local|internal|lan)$/.test(h)) return null
  return u
}
// The main product photo on a store's page: og:image, twitter:image, JSON-LD "image", or <link rel="image_src">.
function findProductImage(html: string): string | null {
  const meta = (key: string) => {
    for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
      const tag = m[0], k = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag), c = /content\s*=\s*["']([^"']+)["']/i.exec(tag)
      if (k && c && k[1].toLowerCase() === key) return c[1].trim()
    }
    return null
  }
  const og = meta("og:image:secure_url") || meta("og:image") || meta("twitter:image") || meta("twitter:image:src")
  if (og) return og
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const stack: any[] = [JSON.parse(m[1])]
      while (stack.length) {
        const n = stack.shift()
        if (!n || typeof n !== "object") continue
        if (Array.isArray(n)) { stack.push(...n); continue }
        const im = n.image
        if (im) { const v = Array.isArray(im) ? im[0] : im; const s = typeof v === "string" ? v : v && (v.url || v.contentUrl); if (s) return String(s) }
        if (n["@graph"]) stack.push(n["@graph"])
      }
    } catch { /* not JSON */ }
  }
  const link = /<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*href\s*=\s*["']([^"']+)["']/i.exec(html)
  return link ? link[1] : null
}

// Product info on a store's page, for filling in a board option: name, brand, model, price, a short description and the store.
// Reads JSON-LD Product data first, then the og:/product: meta tags and the page title.
type ProductInfo = { name?: string; brand?: string; model?: string; price?: number; description?: string; store?: string }
function decodeEntities(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&")
}
function findProductInfo(html: string, pageUrl: string): ProductInfo {
  const info: ProductInfo = {}
  const clean = (v: unknown, max = 300) => { const s = decodeEntities(String(v ?? "")).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : undefined }
  const meta = (key: string) => {
    for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
      const tag = m[0], k = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag), c = /content\s*=\s*["']([^"']*)["']/i.exec(tag)
      if (k && c && k[1].toLowerCase() === key) return c[1]
    }
    return undefined
  }
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const stack: any[] = [JSON.parse(m[1])]
      while (stack.length) {
        const n = stack.shift()
        if (!n || typeof n !== "object") continue
        if (Array.isArray(n)) { stack.push(...n); continue }
        if (n["@graph"]) stack.push(n["@graph"])
        const t = [].concat(n["@type"] || []).map(String)
        if (!t.some((x) => /product/i.test(x))) continue
        info.name ??= clean(n.name, 160)
        info.brand ??= clean(typeof n.brand === "object" ? n.brand && n.brand.name : n.brand, 80)
        info.model ??= clean(n.mpn || n.model || n.sku, 60)
        info.description ??= clean(n.description, 300)
        const offers = [].concat(n.offers || []) as any[]
        for (const o of offers) {
          const p = Number(o && (o.price ?? o.lowPrice ?? (o.priceSpecification && o.priceSpecification.price)))
          if (p > 0 && info.price === undefined) info.price = Math.round(p * 100) / 100
        }
      }
    } catch { /* not JSON */ }
  }
  info.name ??= clean(meta("og:title") || (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1], 160)
  info.description ??= clean(meta("og:description") || meta("description"), 300)
  if (info.price === undefined) { const p = Number(meta("product:price:amount") || meta("og:price:amount") || meta("price")); if (p > 0) info.price = Math.round(p * 100) / 100 }
  let host = ""; try { host = new URL(pageUrl).hostname.replace(/^www\./, "") } catch { /* keep blank */ }
  const stores: Record<string, string> = { "lowes.com": "Lowe's", "homedepot.com": "Home Depot", "amazon.com": "Amazon", "fergusonhome.com": "Ferguson", "build.com": "Build.com", "wayfair.com": "Wayfair", "rejuvenation.com": "Rejuvenation", "potterybarn.com": "Pottery Barn" }
  info.store = stores[host] || clean(meta("og:site_name"), 60) || host || undefined
  return info
}

// Fingerprint of the contract terms, saved with the signature so any later change is detectable.
async function fingerprint(v: unknown) {
  const data = new TextEncoder().encode(JSON.stringify(v))
  const hash = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("")
}
function easternDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
}
function easternStamp(d = new Date()) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d)
}

// ---------- Email (Resend). Off until RESEND_API_KEY is set in Netlify. ----------
const SITE = "https://sovereign-renovations.com"
function owner() { return (Netlify.env.get("PORTAL_NOTIFY") || "ashley@sovereign-renovations.com").trim() }
function escHtml(s: string) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)) }
// Ashley's email signature, the same one as in her Gmail. It goes on the client emails she sends (not Greg's, and not notices).
const SIGN = { name: "Ashley Sovereign", title: "Co-Owner & Designer  |  Sovereign Renovations", phone: "610-883-1787", instagram: "https://www.instagram.com/sovereignrenovations/", facebook: "https://www.facebook.com/SovereignRenovations", tag: "Transforming Spaces, Elevating Homes · Licensed & Insured" }
const signs = (sender: string) => sender.toLowerCase() === owner().toLowerCase()
const signText = () => `\n\n${SIGN.name}\n${SIGN.title}\n${SIGN.phone}\n${owner()}\n${SITE}\nInstagram: ${SIGN.instagram}\nFacebook: ${SIGN.facebook}\n${SIGN.tag}`
function signHtml() {
  const plain = "color:#333333;text-decoration:none", gold = "color:#a8875a;text-decoration:none;font-weight:bold"
  return `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;color:#222222;margin-top:28px;font-family:Arial,sans-serif"><tr>` +
    `<td valign="middle" style="padding:0 18px 0 0"><a href="${SITE}" style="text-decoration:none"><img src="${SITE}/assets/images/brand/seal-light.png" width="96" height="96" alt="Sovereign Renovations" style="display:block;width:96px;height:96px;border:0"></a></td>` +
    `<td valign="middle" style="padding:0 0 0 18px;border-left:2px solid #c7ac87">` +
    `<div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;line-height:24px;color:#111111;letter-spacing:.5px">${SIGN.name}</div>` +
    `<div style="font-size:13px;line-height:18px;color:#a8875a;padding:2px 0 8px">${escHtml(SIGN.title)}</div>` +
    `<div style="font-size:13px;line-height:20px;color:#333333"><a href="tel:+1${SIGN.phone.replace(/\D/g, "")}" style="${plain}">${SIGN.phone}</a><br><a href="mailto:${escHtml(owner())}" style="${plain}">${escHtml(owner())}</a><br><a href="${SITE}" style="${plain}">${SITE.replace("https://", "")}</a></div>` +
    `<div style="font-size:12px;line-height:18px;padding-top:8px"><a href="${SIGN.instagram}" style="${gold}">Instagram</a><span style="color:#cccccc"> &middot; </span><a href="${SIGN.facebook}" style="${gold}">Facebook</a></div>` +
    `<div style="font-size:11px;line-height:16px;color:#888888;padding-top:6px;font-style:italic">${escHtml(SIGN.tag)}</div></td></tr></table>`
}
function htmlOf(text: string, signed = false) {
  const btn = (label: string) => `<a href="$1" style="display:inline-block;background:#1e1a14;color:#ffffff;padding:13px 24px;text-decoration:none;font-family:Arial,sans-serif;font-size:13px;letter-spacing:.14em;text-transform:uppercase">${label}</a>`
  const body = escHtml(text)
    .replace(/^(https:\/\/\S+#setup=[a-f0-9]+)$/m, btn("Set up my portal"))
    .replace(/^(https:\/\/\S+\/portal\/lead\.html\?k=[a-f0-9]+(?:&amp;preview=1)?)$/m, btn("View your page"))
    .replace(/(^|[\s>])(https:\/\/[^\s<"]+)/g, '$1<a href="$2" style="color:#8a6a3c">$2</a>').replace(/\n/g, "<br>")
  return `<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#2b2620;font-size:16px;line-height:1.55">` +
    `<p style="font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#8a6a3c;margin:0 0 18px">Sovereign Renovations</p>${body}` +
    (signed ? signHtml() : `<p style="font-size:12px;color:#8f897e;margin-top:28px;border-top:1px solid #e6dfd2;padding-top:12px">Sovereign Renovations &middot; Raleigh, NC &middot; ${SITE}</p>`) + `</div>`
}
async function sendEmail(to: string[], subject: string, text: string, replyTo?: string, signed = false) {
  const key = Netlify.env.get("RESEND_API_KEY")
  if (!key) return { sent: false, reason: "email-not-set-up" }
  const from = Netlify.env.get("PORTAL_FROM") || "Sovereign Renovations <portal@sovereign-renovations.com>"
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text: signed ? text + signText() : text, html: htmlOf(text, signed), reply_to: replyTo || owner() }),
  })
  const j = await r.json().catch(() => ({}))
  return r.ok ? { sent: true, id: (j as any).id } : { sent: false, reason: (j as any).message || `status-${r.status}` }
}
// Emails Ashley sends to clients go through her own Gmail once GMAIL_APP_PASSWORD (a Google app password for owner()) is set in
// Netlify, so they come from her address and Gmail keeps them in her Sent box. Everyone else's, and all notices, use Resend.
const usesGmail = (sender: string) => !!Netlify.env.get("GMAIL_APP_PASSWORD") && sender.toLowerCase() === owner().toLowerCase()
async function sendGmail(to: string[], subject: string, text: string) {
  const mailer = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 12000,
    auth: { user: owner(), pass: (Netlify.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s/g, "") } })
  // Sign in first: if that fails nothing has gone out, so it's safe to send the email the usual way instead.
  try { await mailer.verify() } catch (e) { console.log("Gmail sign-in failed", String((e as any)?.code || "")); return null }
  try {
    const r = await mailer.sendMail({ from: { name: "Ashley Sovereign", address: owner() }, to, subject, text: text + signText(), html: htmlOf(text, true) })
    return { sent: true, id: r.messageId, via: "gmail" }
  } catch (e) { console.log("Gmail send failed", String((e as any)?.code || "")); return { sent: false, reason: "gmail-send-failed" } }
}
// An email to a client or lead. Once it's sent, Ashley and Greg (the admins) get their own copy, which the client can't see.
// It's a separate email rather than a bcc because its links are changed: a lead's page opens as a preview, so our visits don't
// count as the lead opening it, and a portal invite's private set-a-password link is left out.
async function sendToClient(to: string[], subject: string, text: string, sender: string) {
  const gmail = usesGmail(sender) ? await sendGmail(to, subject, text) : null
  const missed = usesGmail(sender) && !gmail
  const result = gmail || await sendEmail(to, subject, text, sender, signs(sender))
  const team = admins().filter((a) => !to.some((t) => t.toLowerCase() === a))
  if (result.sent && team.length) {
    const safe = text.replace(/https:\/\/\S+#setup=[a-f0-9]+/g, "[their private link to set up the portal]")
      .replace(/(\/portal\/lead\.html\?k=[a-f0-9]+)(?![a-f0-9&])/g, "$1&preview=1")
    const copy = await sendEmail(team, `Copy: ${subject}`, `Copy of the email sent to ${to.join(", ")}:${missed ? "\n(It went from the portal address because the website couldn't sign in to Ashley's Gmail, so it isn't in the Sent box. The app password may need replacing.)" : ""}\n\n${safe}`, sender, signs(sender)).catch(() => ({ sent: false }))
    if (!copy.sent) console.log("client email sent, but the copy to the team failed")
  }
  return result
}
// Notice to Ashley about something the client did. Never blocks the client's save if email fails.
async function noticeToOwner(context: Context, subject: string, text: string, clientEmail: string) {
  const job = sendEmail([owner()], subject, text + `\n\nOpen the admin portal: ${SITE}/portal/admin-home.html`, clientEmail).catch(() => null)
  try { (context as any).waitUntil ? (context as any).waitUntil(job) : await job } catch { await job }
}
async function recipients(project: string) {
  const clients = ((await store().get("clients", { type: "json" })) || {}) as Record<string, { project: string; name?: string }>
  return Object.entries(clients).filter(([, c]) => c.project === project).map(([email, c]) => ({ email, name: c.name || "" }))
}

// What a client does in their portal, for the Activity box on the admin Client info page: project/{id}/activity = [{ at, who, text, board?, view? }].
// Only admins are ever sent this section (it isn't in CLIENT_READ). A visit is logged once per half hour, not on every page they open.
type Act = { text: string; board?: string; view?: boolean }
async function logActivity(project: string, who: string, acts: Act[]) {
  if (!acts.length) return
  try {
    const at = new Date().toISOString(), log = ((await store().get(`project/${project}/activity`, { type: "json" })) || []) as (Act & { at: string; who: string })[]
    const fresh = acts.filter((a) => !a.view || !log.some((x) => x.view && x.who === who && Date.now() - +new Date(x.at) < 30 * 60_000))
    if (fresh.length) await store().setJSON(`project/${project}/activity`, [...log, ...fresh.map((a) => ({ at, who, ...a }))].slice(-300))
  } catch (e) { console.error("portal activity not saved", e) } // never get in the way of the client's page or save
}

async function clientChangeNotice(context: Context, id: string, section: string, before: any, after: any, me: { email: string; name: string }, get: (s: string) => Promise<any>) {
  const who = me.name || me.email
  const bare = (l: string) => l.replace(/^- /, "")
  if (section === "choices") {
    const prev = before || {}, next = after || {}
    const raw = await get("boards")
    const boards = boardsForClient(raw) as { id: string; name: string; many?: boolean; options: { id: string; letter: string; name: string; upgrade: number }[] }[]
    const lines: string[] = [], ids: string[] = []
    for (const b of boards) {
      if (b.many) { // several items, each with a quantity: list everything they have now, and what they took off
        const full = (raw as Board[]).find((x) => x.id === b.id) as Board, now = picksOf(full, next[b.id]), was = picksOf(full, prev[b.id])
        const list = (p: { o: Opt; qty: number }[]) => p.map((x) => `${x.qty} x ${x.o.name || "Option " + x.o.letter}`)
        if (list(now).join("|") === list(was).join("|")) continue
        const over = overFor(full, now), off = was.filter((w) => !now.some((n) => n.o.id === w.o.id)).map((w) => w.o.name || "Option " + w.o.letter)
        lines.push(`- ${b.name}: ${now.length ? list(now).join(", ") : "nothing chosen now"}${over ? ` (upgrade +$${over.toLocaleString("en-US")}, approved as a change order)` : now.length ? " (included)" : ""}${off.length ? `. Took off: ${off.join(", ")}` : ""}`); ids.push(b.id)
        continue
      }
      if (next[b.id] === undefined || next[b.id] === prev[b.id]) continue
      const o = b.options.find((x) => x.id === next[b.id]) || (typeof next[b.id] === "number" ? b.options[next[b.id]] : undefined)
      if (!o) continue
      lines.push(`- ${b.name}: Option ${o.letter}, ${o.name}${o.upgrade ? ` (upgrade +$${o.upgrade.toLocaleString("en-US")}, approved as a change order)` : " (included)"}`); ids.push(b.id)
    }
    await logActivity(id, who, lines.map((l, i) => ({ text: `Chose ${bare(l)}`, board: ids[i] })))
    if (lines.length) await noticeToOwner(context, `${who} made a selection`, `${who} chose:\n${lines.join("\n")}\n\nSee the boards: ${SITE}/portal/admin-boards.html`, me.email)
  }
  if (section === "estimateRequests") {
    const est = (await get("estimate")) || {}, names: Record<string, string> = {}
    for (const it of (Array.isArray(est.items) ? est.items : [])) names[it.id] = it.title || it.text
    const p = (before && before.items) || {}, n = (after && after.items) || {}, lines: string[] = []
    for (const k of new Set([...Object.keys(p), ...Object.keys(n)])) {
      const a = p[k] || {}, b = n[k] || {}, label = names[k] || "an item"
      if (b.remove && !a.remove) lines.push(`- Asked to take off: ${label}`)
      if (!b.remove && a.remove) lines.push(`- Changed their mind, keep: ${label}`)
      if ((b.note || "") !== (a.note || "") && b.note) lines.push(`- Note on ${label}: "${b.note}"`)
    }
    if ((after?.general || "") !== (before?.general || "") && after?.general) lines.push(`- General note: "${after.general}"`)
    const d0 = before?.design || {}, d1 = after?.design || {}
    const MK: Record<string, string> = { yes: "Yes, this is the look they were going for", close: "Close, with a few changes", steer: "Not quite, steer in another direction" }
    if ((d1.mark || "") !== (d0.mark || "") && d1.mark) lines.push(`- Did we hit the mark? ${MK[d1.mark] || d1.mark}`)
    if ((d1.change || "") !== (d0.change || "") && d1.change) lines.push(`- What feels off / what they'd change:\n  "${d1.change}"`)
    if ((d1.colors || "") !== (d0.colors || "") && d1.colors) lines.push(`- Colors to add or try: "${d1.colors}"`)
    if ((d1.explore || "") !== (d0.explore || "") && d1.explore) lines.push(`- To explore / another direction:\n  "${d1.explore}"`)
    await logActivity(id, who, lines.map((l) => ({ text: `Design & estimate: ${bare(l)}` })))
    if (lines.length) await noticeToOwner(context, `${who} added notes on the design & estimate`, `${who} updated the design & estimate page:\n${lines.join("\n")}\n\nReview: ${SITE}/portal/${JSON.stringify(d1) !== JSON.stringify(d0) ? "admin-design" : "admin-estimate"}.html?project=${id}`, me.email)
  }
  if (section === "clientFiles" || section === "clientDates") {
    const seen = new Set((Array.isArray(before) ? before : []).map((x: unknown) => JSON.stringify(x)))
    const added = (Array.isArray(after) ? after : []).filter((x: unknown) => !seen.has(JSON.stringify(x)))
    if (!added.length) return
    const lines = section === "clientFiles"
      ? added.map((f: any) => `- ${f.name}${f.note ? ` ("${f.note}")` : ""}${f.url ? ` ${SITE}${f.url}` : ""}`)
      : added.map((d: any) => `- ${d.what}: ${d.from}${d.to && d.to !== d.from ? " to " + d.to : ""}${d.note ? ` ("${d.note}")` : ""}`)
    await logActivity(id, who, section === "clientFiles" ? added.map((f: any) => ({ text: `Uploaded ${f.name}` })) : lines.map((l) => ({ text: `Added a date to work around: ${bare(l)}` })))
    await noticeToOwner(context, section === "clientFiles" ? `${who} uploaded ${added.length === 1 ? "a file" : added.length + " files"}` : `${who} added a date to work around`, lines.join("\n"), me.email)
  }
}

// ---------- Sign-in accounts (Netlify Identity admin) ----------
function identity() { return getIdentityConfig() as { url: string; token?: string } | null }
async function idFetch(path: string, init: RequestInit = {}) {
  const cfg = identity(); if (!cfg?.token) throw new Error("identity-admin-unavailable")
  return fetch(`${cfg.url}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}`, ...(init.headers || {}) } })
}
async function findUser(email: string): Promise<{ id: string; email: string } | null> {
  for (let page = 1; page <= 20; page++) {
    const r = await idFetch(`/admin/users?per_page=100&page=${page}`); if (!r.ok) return null
    const users = (((await r.json()) as any).users || []) as { id: string; email: string }[]
    const u = users.find((x) => (x.email || "").toLowerCase() === email); if (u) return u
    if (users.length < 100) return null
  }
  return null
}
async function ensureUser(email: string, name: string) {
  const found = await findUser(email); if (found) return found
  const pw = crypto.randomUUID() + crypto.randomUUID()  // placeholder until the client chooses their own
  const r = await idFetch("/admin/users", { method: "POST", body: JSON.stringify({ email, password: pw, confirm: true, user_metadata: { full_name: name } }) })
  if (!r.ok) { const again = await findUser(email); if (again) return again; throw new Error(`create-user-${r.status}`) }
  return (await r.json()) as { id: string; email: string }
}
function token() { const b = new Uint8Array(24); crypto.getRandomValues(b); return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("") }
const SETUP_DAYS = 7

// ---------- Lead steps (SOP): the next thing to do for each open lead, with a due date ----------
const DAY = 86400000
function eday(iso?: string) { if (!iso) return ""; const d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso); return isNaN(+d) ? "" : easternDate(d) }
function plus(iso: string | undefined, days: number) { const d = new Date((iso && iso.length === 10 ? iso + "T12:00:00" : iso) || Date.now()); return easternDate(new Date(+d + days * DAY)) }
function nextStep(l: any): { key: string; text: string; due: string } | null {
  const since = l.statusAt || l.updatedAt || l.at, steps = l.steps || {}, today = easternDate()
  switch (l.status) {
    case "new": return { key: "contact", text: "Make contact and schedule the consult", due: eday(l.at) || today }
    case "contacted": return { key: "schedule", text: "Schedule the consult", due: plus(since, 2) }
    case "consult": {
      const c = eday(l.consult)
      if (!c) return { key: "schedule", text: "Set the consult date", due: today }
      return c >= today ? { key: "consult", text: "Consultation", due: c } : { key: "owe", text: "Consult done? Move to Owe Them Ballpark", due: c }
    }
    case "owe": return { key: "ballpark", text: "Send the ballpark (Ashley: 3D concept, Greg: ballpark email)", due: plus(l.consult || since, 14) }
    case "ballpark": {
      if (!steps.spam) return { key: "spam", text: "Text them to check spam for the ballpark", due: plus(since, 1) }
      return { key: "follow", text: "Ballpark follow-up is drafted: review and send it", due: plus(since, 3) }
    }
    case "followed": {
      const last = [since, steps.checkin].filter(Boolean).sort().pop()
      return { key: "checkin", text: "Check-in is drafted: review and send it", due: plus(last, 7) }
    }
    case "signed": return { key: "deposit", text: "Collect the design deposit", due: plus(l.agreement?.at || since, 3) }
    case "paid": return { key: "setup", text: "Turn into a project (sends their portal invite)", due: eday(since) || today }
    default: return null
  }
}
const withNext = (l: any) => ({ ...l, next: nextStep(l) })
function setStatus(l: any, status: string) { if (l.status !== status) { l.status = status; l.statusAt = new Date().toISOString(); l.steps = {} } }

// ---------- Orders: one row per chosen selection (plus items added by hand), with ordering status ----------
function orderRows(boards: any, choices: any, orders: any) {
  const o = orders && typeof orders === "object" ? orders : {}, st = o.items || {}, ch = choices || {}
  const rows: any[] = []
  for (const b of (Array.isArray(boards) ? boards : []) as Board[]) {
    if (!b || b.status !== "sent") continue
    if (b.many) { // one row per item; an item they took off after it was ordered stays listed, marked changed
      const picks = picksOf(b, ch[b.id])
      for (const opt of (b.options || []) as any[]) {
        const key = `${b.id}:${opt.id}`, s = st[key] || {}, p = picks.find((x) => x.o.id === opt.id), started = !!(s.status && s.status !== "todo")
        if (!p && !started) continue
        rows.push({ key, changed: started && (!p || !!(s.choice && s.choice !== `${opt.id}x${p.qty}`)), item: b.name || "", group: b.group || "", choice: opt.name || "", details: opt.details || "", vendor: s.vendor ?? opt.vendor ?? "",
          qty: Number(s.qty ?? p?.qty) || 1, cost: Number(s.cost ?? opt.cost) || 0, link: opt.link || "", status: s.status || "todo", orderNo: s.orderNo || "", orderedAt: s.orderedAt || "", receivedAt: s.receivedAt || "", receipt: s.receipt || null, note: s.note || "", source: "board" })
      }
      continue
    }
    const opts = b.options || [], c = ch[b.id], pick: any = opts.find((x) => x.id === c) || (typeof c === "number" ? opts[c] : null)
    if (!pick) continue
    const s = st[b.id] || {}
    const changed = !!(s.choice && s.choice !== pick.id && s.status && s.status !== "todo")
    rows.push({ key: b.id, changed, item: b.name || "", group: b.group || "", choice: pick.name || "", details: pick.details || "", vendor: s.vendor ?? pick.vendor ?? "", qty: Number(s.qty ?? pick.qty) || 1,
      cost: Number(s.cost ?? pick.cost) || 0, link: pick.link || "", status: s.status || "todo", orderNo: s.orderNo || "", orderedAt: s.orderedAt || "", receivedAt: s.receivedAt || "", receipt: s.receipt || null, note: s.note || "", source: "board" })
  }
  for (const x of (Array.isArray(o.extra) ? o.extra : [])) rows.push({ ...x, source: "added" })
  return rows
}

// ---------- Contacts: every lead also becomes (or updates) a contact on the admin Contacts page ----------
async function syncLeadContact(l: any) {
  try {
    const key = "project/company/contacts"
    const list = (((await store().get(key, { type: "json" })) || []) as any[])
    const digits = (p: string) => String(p || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "")
    let c = list.find((x) => x.lead === l.id)
      || (l.email && list.find((x) => x.email && x.email.toLowerCase() === String(l.email).toLowerCase()))
      || (digits(l.phone).length >= 10 && list.find((x) => digits(x.phone) === digits(l.phone)))
    const isClient = l.status === "project" || !!l.project
    if (!c) {
      if (!l.name && !l.email && !l.phone) return
      c = { id: "c" + rid(), type: isClient ? "client" : "lead", name: l.name || "", email: (l.email || "").toLowerCase(), phone: l.phone || "", address: l.address || "",
        notes: l.message ? String(l.message).slice(0, 300) : "", source: l.source === "website" ? "Website form" : "Leads", added: easternDate(), lead: l.id }
      list.push(c)
    } else {
      c.lead = l.id
      for (const k of ["name", "email", "phone", "address"]) if (l[k] && !c[k]) c[k] = k === "email" ? String(l[k]).toLowerCase() : l[k]
      if (c.type !== "client" && c.type !== "sub" && c.type !== "vendor") c.type = isClient ? "client" : "lead"
    }
    if (isClient) { c.type = c.type === "sub" || c.type === "vendor" ? c.type : "client"; if (l.project) c.project = l.project }
    await store().setJSON(key, list)
  } catch (e) { console.log("contact sync failed", String((e as Error)?.message || e)) }
}

type Person = { name?: string; email?: string; phone?: string }
type ProjectRec = { id: string; name: string; type?: string; phase?: string; contact?: string; total?: number; address?: string; drive?: string; clients: Person[]; createdAt?: string; createdBy?: string; updatedAt?: string }
async function registry() { return ((await store().get("projects", { type: "json" })) || {}) as Record<string, ProjectRec> }
async function clientsMap() { return ((await store().get("clients", { type: "json" })) || {}) as Record<string, any> }

export default async (req: Request, context: Context) => {
  const parts = new URL(req.url).pathname.replace(/^\/api\/portal\/?/, "").split("/").filter(Boolean)

  // POST /api/portal/setup  { token, password }  -> a client chooses their password from the invite link (no sign-in needed)
  if (parts[0] === "setup" && req.method === "POST") {
    const { token: t, password } = await req.json().catch(() => ({}))
    const tk = String(t || "").replace(/[^a-f0-9]/g, "")
    const pw = String(password || "")
    if (!tk) return json({ error: "bad-link" }, 400)
    if (pw.length < 8) return json({ error: "password-too-short" }, 400)
    const rec = (await store().get(`setup/${tk}`, { type: "json" })) as { email: string; project: string; exp: string; used?: string } | null
    if (!rec || rec.used || new Date(rec.exp) < new Date()) return json({ error: "link-expired" }, 410)
    const u = await findUser(rec.email); if (!u) return json({ error: "no-account" }, 410)
    const r = await idFetch(`/admin/users/${u.id}`, { method: "PUT", body: JSON.stringify({ password: pw, confirm: true }) })
    if (!r.ok) return json({ error: "could-not-set-password", status: r.status }, 502)
    await store().setJSON(`setup/${tk}`, { ...rec, used: new Date().toISOString() })
    const map = await clientsMap(); if (map[rec.email]) { map[rec.email].passwordSetAt = new Date().toISOString(); await store().setJSON("clients", map) }
    return json({ ok: true, email: rec.email })
  }

  // POST /api/portal/intake-lead  -> a website contact form lead, handed over by the submission-created function
  if (parts[0] === "intake-lead" && req.method === "POST") {
    const key = Netlify.env.get("RESEND_API_KEY") || ""
    const want = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key + ":sovereign-lead-intake")))).map((b) => b.toString(16).padStart(2, "0")).join("")
    if (!key || req.headers.get("x-intake") !== want) return json({ error: "forbidden" }, 403)
    const d = await req.json().catch(() => ({})) as any
    const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n)
    const lead = { id: rid(), name: clip(d.name, 120), phone: clip(d.phone, 40), email: clip(d.email, 150).toLowerCase(), address: clip(d.address, 200), message: clip(d.message, 5000),
      source: "website", status: "new", at: clip(d.at, 40) || new Date().toISOString(), submissionId: clip(d.submissionId, 60), notes: [] as unknown[] }
    if (!lead.name && !lead.email && !lead.phone) return json({ ok: true, skipped: "empty" })
    const leads = ((await store().get("leads", { type: "json" })) || []) as any[]
    if (lead.submissionId && leads.some((l) => l.submissionId === lead.submissionId)) return json({ ok: true, skipped: "duplicate" })
    leads.unshift(lead); await store().setJSON("leads", leads.slice(0, 500))
    await syncLeadContact(lead)
    await sendEmail([owner()], `New website lead: ${lead.name || lead.email || "someone"}`,
      `New lead from the website:\n\n${lead.name || "(no name)"}\nPhone: ${lead.phone || "-"}\nEmail: ${lead.email || "-"}\nAddress: ${lead.address || "-"}\n\n${lead.message ? `"${lead.message}"\n\n` : ""}See it in your portal: ${SITE}/portal/admin-home.html#leads`,
      lead.email || undefined).catch(() => null)
    return json({ ok: true, id: lead.id })
  }

  // Claude's hourly consult-notes check (header X-Claude-Key, checked against CONSULT_NOTES_SHA256):
  //  GET claude-consult/pending                  -> leads with finished, fully uploaded recordings that don't have notes yet
  //  GET claude-consult/audio/:lead/:rid/:n      -> one uploaded piece of a recording
  //  PUT claude-consult/notes/:lead {from, summary, family, sections, fill} -> saves the notes; fills only questions nobody answered
  if (parts[0] === "claude-consult") {
    const given = req.headers.get("x-claude-key") || ""
    const hash = given ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(given)))).map((x) => x.toString(16).padStart(2, "0")).join("") : ""
    if (hash !== CONSULT_NOTES_SHA256) return json({ error: "forbidden" }, 403)
    const leads = ((await store().get("leads", { type: "json" })) || []) as any[]
    if (parts[1] === "pending" && req.method === "GET") {
      const out = []
      for (const l of leads.filter((x) => x.consultForm || x.surveyForm)) {
        for (const kind of ["consult", "survey"]) {
          if (!(kind === "survey" ? l.surveyForm : l.consultForm)) continue
          const c = (await store().get(`${kind}/${l.id}`, { type: "json" })) as any; if (!c) continue
          const ready = (c.recordings || []).filter((r: any) => r.done && r.uploaded && r.parts > 0)
          const done = new Set(c.notes?.from || [])
          if (ready.length && ready.some((r: any) => !done.has(r.rid))) out.push({ lead: l.id, kind, name: l.name || "", room: c.room, visitedAt: c.visitedAt, recordings: ready, answers: c.answers || {}, notes: c.notes || null })
        }
      }
      return json({ pending: out })
    }
    if (parts[1] === "audio" && parts[2] && parts[3] && parts[4] && req.method === "GET") {
      const got = await files().getWithMetadata(`lead-${clean(parts[2])}/au-${clean(parts[3])}-${Number(parts[4]) || 0}`, { type: "arrayBuffer" }); if (!got) return json({ error: "not-found" }, 404)
      return new Response(got.data as ArrayBuffer, { headers: { "Content-Type": String((got.metadata as any)?.type || "audio/mp4"), "Cache-Control": "no-store" } })
    }
    if (parts[1] === "notes" && parts[2] && req.method === "PUT") {   // notes/:lead (consult) or notes/:lead/survey
      const l = leads.find((x) => x.id === parts[2]); if (!l) return json({ error: "not-found" }, 404)
      const kind = parts[3] === "survey" ? "survey" : "consult"
      const c = (await store().get(`${kind}/${l.id}`, { type: "json" })) as any; if (!c) return json({ error: "no-" + kind }, 404)
      const b = (await req.json().catch(() => ({}))) as any, str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n), now = new Date().toISOString()
      const sections: Record<string, string> = {}
      for (const [k, v] of Object.entries(b.sections && typeof b.sections === "object" ? b.sections : {})) if (str(v, 4000)) sections[clean(k)] = str(v, 4000)
      c.notes = { summary: str(b.summary, 6000), family: str(b.family, 3000), sections, from: [...new Set([...(c.notes?.from || []), ...(Array.isArray(b.from) ? b.from : []).map((x: unknown) => clean(String(x)))])], at: now }
      const filled: string[] = []
      c.answers = c.answers || {}; c.stamps = c.stamps || {}
      for (const [k, v] of Object.entries(b.fill && typeof b.fill === "object" ? b.fill : {})) {
        const key = String(k).slice(0, 60), cur = c.answers[key]
        if (cur !== undefined && cur !== "" && !(Array.isArray(cur) && !cur.length)) continue   // never change what Ashley or Greg answered
        const val = Array.isArray(v) ? v.slice(0, 20).map((x) => str(x, 200)).filter(Boolean) : str(v, 2000); if (!val || (Array.isArray(val) && !val.length)) continue
        c.answers[key] = val; c.stamps[key] = now; filled.push(key)
      }
      c.fromRecording = [...new Set([...(c.fromRecording || []), ...filled])]
      c.updatedAt = now; await store().setJSON(`${kind}/${l.id}`, c)
      l.notes = [...(l.notes || []), { at: now, by: "Claude", text: `${kind === "survey" ? "Site survey" : "Consult"} notes added from the recording` }]; l.updatedAt = now; await store().setJSON("leads", leads)
      return json({ ok: true, filled })
    }
    return json({ error: "method" }, 405)
  }

  // POST /api/portal/estimate-import/:project  (header X-Claude-Key; only its SHA-256 is kept here) -> Claude fills a job's Design & Estimate lines
  // from its QuickBooks estimate. Creates a draft (never shares it). Won't replace lines the client has already seen unless force=true.
  if (parts[0] === "estimate-import" && parts[1] && req.method === "POST") {
    const given = req.headers.get("x-claude-key") || ""
    const hash = given ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(given)))).map((x) => x.toString(16).padStart(2, "0")).join("") : ""
    if (hash !== CLAUDE_IMPORT_SHA256) return json({ error: "forbidden" }, 403)
    const pid = clean(parts[1]), b = (await req.json().catch(() => ({}))) as any
    const clipS = (v: unknown, n: number) => String(v ?? "").slice(0, n)
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 120).map((x: any) => ({
      id: rid(), title: clipS(x.title, 120).trim(), text: clipS(x.text, 4000).trim(), heading: !!x.heading, fixed: !!x.fixed,
      price: x.heading || x.price === null || x.price === "" || x.price === undefined || isNaN(Number(x.price)) ? null : Number(x.price), removed: false,
    })).filter((x: any) => x.title || x.text)
    const k = `project/${pid}/estimate`, cur = ((await store().get(k, { type: "json" })) || null) as any
    if (b.peek === true) return json({ ok: true, project: pid, status: cur?.status || null, lines: (cur?.items || []).map((x: any) => (x.heading ? "# " : "") + (x.title || String(x.text || "").split("\n")[0]) + (x.price != null ? ` $${x.price}` : "")), source: cur?.source || null, qbLink: !!cur?.qbLink, updatedAt: cur?.updatedAt || null })
    if (!items.length && cur && typeof b.qbLink === "string" && b.qbLink) { // link only: leave the lines (and any edits) alone
      await store().setJSON(k, { ...cur, qbLink: clipS(b.qbLink, 500), updatedAt: new Date().toISOString() })
      return json({ ok: true, project: pid, updated: "qbLink", status: cur.status })
    }
    if (!items.length) return json({ error: "no-items" }, 400)
    if (cur && cur.status === "shared" && b.force !== true) return json({ error: "already-shared", hint: "send force=true to replace" }, 409)
    const next = { status: "draft", intro: "", qbLink: "", pdf: null, plans: [], ...(cur || {}), items, source: { from: "quickbooks", ...(b.source || {}), at: new Date().toISOString() }, updatedAt: new Date().toISOString() }
    if (typeof b.qbLink === "string" && b.qbLink) next.qbLink = clipS(b.qbLink, 500)
    await store().setJSON(k, next)
    await store().setJSON(`project/${pid}/updated`, { at: new Date().toISOString(), by: "claude", section: "estimate" })
    return json({ ok: true, project: pid, lines: items.length, total: items.reduce((t: number, x: any) => t + (x.price || 0), 0), status: next.status })
  }

  // GET /api/portal/lead-feed/:token  -> plain-text list of open lead steps for Claude's morning brief (no sign-in; the token is the pass)
  if (parts[0] === "lead-feed" && parts[1] && req.method === "GET") {
    const want = ((await store().get("leadFeed", { type: "json" })) as { token: string } | null)?.token
    if (!want || String(parts[1]) !== want) return new Response("Not found", { status: 404 })
    const leads = ((await store().get("leads", { type: "json" })) || []) as any[], today = easternDate()
    const rows = leads.map((l) => ({ l, n: nextStep(l) })).filter((x) => x.n).sort((a, b) => (a.n!.due < b.n!.due ? -1 : 1))
    const lines = rows.map(({ l, n }) => `${n!.due <= today ? (n!.due < today ? "OVERDUE" : "DUE TODAY") : "upcoming"} | due ${n!.due} | lead ${l.id} | step ${n!.key} | ${l.name || l.email || "Lead"} | ${n!.text}`)
    return new Response(`Sovereign Renovations open lead steps as of ${today} (Eastern). One line per lead: status | due date | lead id | step key | name | what to do.\n` + (lines.join("\n") || "(none)") + "\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } })
  }

  // GET /api/portal/orders-feed/:token -> JSON of every project's ordered items, for the 2pm sweep that fills each job's Cost Detail Purchases tab
  if (parts[0] === "orders-feed" && parts[1] && req.method === "GET") {
    const want = ((await store().get("leadFeed", { type: "json" })) as { token: string } | null)?.token
    if (!want || String(parts[1]) !== want) return new Response("Not found", { status: 404 })
    const reg = await registry(), ids = new Set<string>(Object.keys(reg))
    const { blobs } = await store().list({ prefix: "project/" })
    for (const b of blobs) if (b.key.endsWith("/orders")) ids.add(b.key.split("/")[1])
    const out: any[] = []
    for (const id of ids) {
      if (id === "company") continue
      const get = (sec: string) => store().get(`project/${id}/${sec}`, { type: "json" }) as Promise<any>
      const [orders, boards, choices, meta] = await Promise.all([get("orders"), get("boards"), get("choices"), get("meta")])
      const rows = orderRows(boards, choices, orders).filter((r) => r.status === "ordered" || r.status === "received")
      if (rows.length) out.push({ project: id, name: reg[id]?.name || meta?.name || id, address: reg[id]?.address || "", items: rows })
    }
    return json({ asOf: new Date().toISOString(), projects: out })
  }

  // GET /api/portal/schedule-feed/:token -> each project's approximate start date (from Key dates), for the morning brief
  if (parts[0] === "schedule-feed" && parts[1] && req.method === "GET") {
    const want = ((await store().get("leadFeed", { type: "json" })) as { token: string } | null)?.token
    if (!want || String(parts[1]) !== want) return new Response("Not found", { status: 404 })
    const reg = await registry(), out: any[] = [], ids = new Set<string>(Object.keys(reg))
    for (const b of (await store().list({ prefix: "project/" })).blobs) if (b.key.endsWith("/dates")) ids.add(b.key.split("/")[1])
    for (const id of ids) {
      if (id === "company") continue
      const dates = ((await store().get(`project/${id}/dates`, { type: "json" })) || []) as any[]
      const sop = dates.find((d) => d && d.sop === "start" && d.date)
      const any = sop || dates.filter((d) => d && d.date && /construction start|demo/i.test(d.what || "")).sort((a, b) => (a.date < b.date ? -1 : 1))[0]
      const meta = (await store().get(`project/${id}/meta`, { type: "json" })) as any
      if (any) out.push({ project: id, name: reg[id]?.name || meta?.name || (id === "rusk" ? "Rusk Kitchen" : id), start: any.date })
    }
    return json({ asOf: new Date().toISOString(), projects: out })
  }

  // ---------- Lead pages (no sign-in: the private link's key is the pass) ----------
  // GET  /api/portal/lead-page/:key            -> what the lead's page shows (and records that they opened it)
  // GET  /api/portal/lead-page/:key/img/:fid   -> the concept picture
  // POST /api/portal/lead-page/:key/act {kind: question|resched|no|sign, text, why, name}
  // POST /api/portal/lead-page/:key/track {kind: walk|yes|pay}  -> notes the click for the Activity box (no email)
  if (parts[0] === "lead-page" && parts[1]) {
    const key = String(parts[1]).replace(/[^a-f0-9]/g, "")
    const id = key ? ((await store().get(`leadkey/${key}`, { type: "json" })) as { id: string } | null)?.id : null
    const leads = ((await store().get("leads", { type: "json" })) || []) as any[]
    const l = id ? leads.find((x) => x.id === id) : null
    if (!l) return json({ error: "not-found" }, 404)
    // A draft (concept & ballpark Ashley and Greg are still working on) is shown only with the lead's secret draft key (?d=...).
    const dk = String(new URL(req.url).searchParams.get("d") || "").replace(/[^a-f0-9]/g, "")
    const isDraft = !!(dk && l.draftKey && dk === l.draftKey)
    const draftPage = isDraft ? ((await store().get(`leadpage-draft/${l.id}`, { type: "json" })) as any) : null
    const page = (draftPage || (await store().get(`leadpage/${l.id}`, { type: "json" })) || {}) as any
    if (req.method === "GET" && parts[2] === "img" && parts[3]) {
      if (/^(cp|au)-/.test(clean(parts[3]))) return new Response("Not found", { status: 404 }) // consult photos and recordings are internal, never on the lead's page
      const got = await files().getWithMetadata(`lead-${l.id}/${clean(parts[3])}`, { type: "arrayBuffer" })
      if (!got) return new Response("Not found", { status: 404 })
      return new Response(got.data as ArrayBuffer, { headers: { "Content-Type": String((got.metadata as any)?.type || "image/jpeg"), "Cache-Control": "private, max-age=3600" } })
    }
    if (req.method === "GET" && !parts[2]) {
      if (req.headers.get("x-preview") !== "1" && !isDraft) {
        const now = new Date().toISOString(), earlier = [l.viewedAt, l.lastViewedAt]; if (!l.viewedAt) l.viewedAt = now; l.lastViewedAt = now; l.views = (l.views || 0) + 1
        await store().setJSON("leads", leads)
        await trackLead(l.id, "view", now, earlier)
      }
      const first = String(page.first || l.name || "").trim().split(/\s+/)[0] || ""
      return json({ first, type: page.type || "Kitchen", spaces: page.spaces || "", stage: page.stage === "ballpark" ? "ballpark" : "consult", consult: page.consult || l.consult || "", length: page.length || "about an hour",
        address: page.address || l.address || "", who: page.who || "Ashley & Greg", concept: page.concept ? `/api/portal/lead-page/${key}/img/${page.concept}` : "", walk: page.walk || "",
        scope: Array.isArray(page.scope) ? page.scope : [], factors: Array.isArray(page.factors) ? page.factors : [], low: Number(page.low) || 0, high: Number(page.high) || 0,
        deposit: depositOf(page), payUrl: payUrlOf(page), note: page.note || "",
        agreement: l.agreement ? { name: l.agreement.name, at: l.agreement.at } : null, paid: l.status === "paid" || l.status === "project", declined: !!l.declinedAt, draft: !!draftPage })
    }
    if (req.method === "POST" && parts[2] === "track") {
      const b = await req.json().catch(() => ({})) as any
      if (!TRACK_KINDS.includes(b?.kind)) return json({ error: "bad-kind" }, 400)
      if (req.headers.get("x-preview") !== "1" && !isDraft) await trackLead(l.id, b.kind, new Date().toISOString())
      return json({ ok: true })
    }
    if (req.method === "POST" && parts[2] === "act") {
      const b = await req.json().catch(() => ({})) as any
      const kind = String(b.kind || ""), text = String(b.text || "").trim().slice(0, 3000), why = String(b.why || "").slice(0, 60)
      if (!["question", "resched", "no", "sign"].includes(kind)) return json({ error: "bad-kind" }, 400)
      if ((l.notes || []).filter((n: any) => n.by === "lead").length > 60) return json({ error: "too-many" }, 429)
      const who = l.name || "Your lead", at = new Date().toISOString()
      const say = (t: string) => { l.notes = [...(l.notes || []), { at, by: "lead", text: t }] }
      if (kind === "sign") {
        const name = String(b.name || "").trim().slice(0, 120)
        if (name.length < 3 || !b.agree) return json({ error: "name-and-agree-required" }, 400)
        if (l.agreement) return json({ ok: true, agreement: { name: l.agreement.name, at: l.agreement.at } })
        const deposit = page.deposit === undefined || page.deposit === "" ? 1500 : Number(page.deposit) || 0
        const terms = { type: page.type || "Kitchen", deposit, text: String(b.terms || "").slice(0, 4000) }
        l.agreement = { name, at, stamp: easternStamp(), ip: req.headers.get("x-nf-client-connection-ip") || "", agent: (req.headers.get("user-agent") || "").slice(0, 200), deposit, terms, hash: await fingerprint(terms) }
        setStatus(l, "signed"); say(`Signed the design agreement as "${name}" (deposit $${deposit.toLocaleString("en-US")}).`)
        await store().setJSON("leads", leads)
        await noticeToOwner(context, `${who} signed the design agreement`, `${who} signed the design agreement on their lead page as "${name}" (${easternStamp()}).\n\nDesign deposit: $${deposit.toLocaleString("en-US")}. ${payUrlOf(page) ? "They were sent to your QuickBooks pay link next." : "There's no QuickBooks pay link on their page yet, so send them the invoice."}\n\nWhen the deposit comes in, mark it paid on the lead and turn it into a project to send their portal invite.`, l.email || owner())
        return json({ ok: true, agreement: { name, at } })
      }
      if (kind === "no") { l.declinedAt = at; say(`Said "not right now"${why ? ` (${why})` : ""}${text ? `: "${text}"` : ""}`) }
      else say(`${kind === "resched" ? "Asked for a different consult time" : "Asked a question"}: "${text}"`)
      if (kind !== "no" && !text) return json({ error: "empty" }, 400)
      await store().setJSON("leads", leads)
      const subj = kind === "no" ? `${who} said "not right now"` : kind === "resched" ? `${who} needs a different consult time` : `${who} asked a question`
      await noticeToOwner(context, subj, `${who} wrote from their lead page${why ? ` (reason: ${why})` : ""}:\n\n${text ? `"${text}"` : "(no message)"}\n\n${l.phone ? `Phone: ${l.phone}\n` : ""}${l.email ? `Email: ${l.email}\n` : ""}`, l.email || owner())
      return json({ ok: true })
    }
    return json({ error: "method" }, 405)
  }

  // GET /api/portal/libimg/:fid -> a library product photo (public: product pictures only, so client boards can show them)
  if (parts[0] === "libimg" && parts[1] && req.method === "GET") {
    const r = await files().getWithMetadata(`libimg/${clean(parts[1])}`, { type: "arrayBuffer" })
    if (!r) return json({ error: "not-found" }, 404)
    const m = r.metadata as { type?: string }
    return new Response(r.data, { headers: { "Content-Type": m.type || "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" } })
  }

  const me = await whoAmI()
  if (!me) return json({ error: "signed-out" }, 401)

  // POST /api/portal/libimg/copy {url} (admin) -> keep our own copy of a library photo (e.g. from Houzz Pro), returns {url}
  if (parts[0] === "libimg" && parts[1] === "copy" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const { url } = await req.json().catch(() => ({})) as { url?: string }
    let u: URL
    try { u = new URL(String(url || "")) } catch { return json({ error: "bad-url" }, 400) }
    if (u.protocol !== "https:" || !/(^|\.)(amazonaws\.com|hzcdn\.com|houzz\.com)$/.test(u.hostname)) return json({ error: "host-not-allowed" }, 400)
    const r = await fetch(u.href)
    if (!r.ok) return json({ error: "fetch-failed", status: r.status }, 502)
    const buf = await r.arrayBuffer()
    if (!buf.byteLength || buf.byteLength > MAX_FILE) return json({ error: "size", size: buf.byteLength }, 400)
    const b = new Uint8Array(buf.slice(0, 12))
    const type = b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0x47 && b[1] === 0x49 ? "image/gif" : b[8] === 0x57 && b[9] === 0x45 ? "image/webp" : ""
    if (!type) return json({ error: "not-an-image" }, 400)
    const fid = rid()
    await files().set(`libimg/${fid}`, buf, { metadata: { type, from: u.href.slice(0, 300), at: new Date().toISOString() } })
    return json({ ok: true, url: `/api/portal/libimg/${fid}`, type, size: buf.byteLength })
  }

  // POST /api/portal/libimg/from-link {url} (admin) -> read a product page, find its main photo
  // (og:image, twitter:image, JSON-LD "image" or image_src), keep our own copy, return {url}
  if (parts[0] === "libimg" && parts[1] === "from-link" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const { url } = await req.json().catch(() => ({})) as { url?: string }
    const page = safeUrl(String(url || ""))
    if (!page) return json({ error: "bad-url" }, 400)
    const UA = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", Accept: "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" }
    let img: URL | null = null, info: ProductInfo = {}
    const direct = await fetch(page.href, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(12000) }).catch(() => null)
    if (!direct || !direct.ok) return json({ error: "page-blocked", status: direct ? direct.status : 0 }, 502)
    if ((direct.headers.get("content-type") || "").startsWith("image/")) img = page
    else {
      const html = (await direct.text()).slice(0, 2_000_000)
      info = findProductInfo(html, direct.url || page.href)
      const found = findProductImage(html)
      if (found) { try { img = safeUrl(new URL(found.replace(/&amp;/g, "&"), direct.url || page.href).href) } catch { img = null } }
    }
    // No photo on the page: still send back the product info so the option's name, price and store fill in.
    if (!img) return info.name ? json({ ok: true, url: null, info, photoError: "no-photo-on-page" }) : json({ error: "no-photo-on-page" }, 404)
    const r = await fetch(img.href, { headers: { ...UA, Referer: page.href }, signal: AbortSignal.timeout(12000) }).catch(() => null)
    if (!r || !r.ok) return info.name ? json({ ok: true, url: null, info, photoError: "photo-blocked" }) : json({ error: "photo-blocked", status: r ? r.status : 0 }, 502)
    const buf = await r.arrayBuffer()
    if (!buf.byteLength || buf.byteLength > MAX_FILE) return json({ error: "size", size: buf.byteLength }, 400)
    const b = new Uint8Array(buf.slice(0, 12))
    const type = b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0x47 && b[1] === 0x49 ? "image/gif" : b[8] === 0x57 && b[9] === 0x45 ? "image/webp" : ""
    if (!type) return json({ error: "not-an-image" }, 400)
    const fid = rid()
    await files().set(`libimg/${fid}`, buf, { metadata: { type, from: page.href.slice(0, 300), at: new Date().toISOString() } })
    return json({ ok: true, url: `/api/portal/libimg/${fid}`, type, size: buf.byteLength, info })
  }

  // GET /api/portal/me  (also tells Ashley the first time a client signs in)
  if (parts[0] === "me") {
    if (me.role === "client") {
      const map = await clientsMap()
      if (map[me.email] && !map[me.email].firstLogin) {
        map[me.email].firstLogin = new Date().toISOString(); await store().setJSON("clients", map)
        const reg = await registry(), pname = reg[me.project || ""]?.name || me.project
        await noticeToOwner(context, `${me.name || me.email} signed in to the portal`, `${me.name || me.email} (${me.email}) just signed in to the ${pname} portal for the first time.`, me.email)
      }
    }
    return json(me.role === "admin" ? { ...me, signed: signs(me.email) } : me)
  }

  // GET /api/portal/projects  (admin) -> every project set up in the portal, with each person's sign-in status
  if (parts[0] === "projects" && req.method === "GET") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const reg = await registry(), map = await clientsMap()
    const list = Object.values(reg).map((p) => ({ ...p, clients: (p.clients || []).map((c) => {
      const m = map[(c.email || "").toLowerCase()] || {}
      return { ...c, invitedAt: m.invitedAt || null, passwordSetAt: m.passwordSetAt || null, firstLogin: m.firstLogin || null }
    }) }))
    return json({ projects: list })
  }

  // POST /api/portal/projects  (admin) -> create or update a project from the Set up portal steps
  if (parts[0] === "projects" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const b = await req.json().catch(() => null) as any
    const id = clean(String(b?.id || ""))
    const name = String(b?.name || "").trim().slice(0, 120)
    if (!id || !name || id === "company") return json({ error: "id-and-name-required" }, 400)
    const people: Person[] = (Array.isArray(b.clients) ? b.clients : []).slice(0, 6).map((c: any) => ({
      name: String(c.name || "").trim().slice(0, 100), email: String(c.email || "").trim().toLowerCase().slice(0, 150), phone: String(c.phone || "").trim().slice(0, 40),
    })).filter((c: Person) => c.name || c.email)
    for (const c of people) if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) return json({ error: "bad-email", email: c.email }, 400)
    const reg = await registry(), now = new Date().toISOString(), prev = reg[id]
    const rec: ProjectRec = { id, name, type: String(b.type || ""), phase: String(b.phase || ""), contact: String(b.contact || "Ashley"), total: Number(b.total) || 0,
      address: String(b.address || "").slice(0, 200), drive: String(b.drive || "").slice(0, 300), clients: people,
      createdAt: prev?.createdAt || now, createdBy: prev?.createdBy || me.email, updatedAt: now }
    reg[id] = rec; await store().setJSON("projects", reg)
    const key = `project/${id}`
    await store().setJSON(`${key}/meta`, { name, type: rec.type, phase: rec.phase, contact: rec.contact, total: rec.total, address: rec.address, clients: people.map((c) => ({ name: c.name })) })
    if (b.visibility && typeof b.visibility === "object") await store().setJSON(`${key}/visibility`, b.visibility)
    // Starter boards and dates only fill an empty project, so re-running setup never wipes work.
    if (Array.isArray(b.boards) && b.boards.length && !(await store().get(`${key}/boards`, { type: "json" }))) await store().setJSON(`${key}/boards`, b.boards.slice(0, 40))
    if (Array.isArray(b.dates)) { // the setup page shows the current dates, so what it sends is the new list
      const dates = b.dates.slice(0, 30).map((d: any) => ({ ...(d && typeof d === "object" ? d : {}), what: String(d.what || "").slice(0, 120), date: /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : "", note: String(d.note || "").slice(0, 200) })).filter((d: any) => d.what)
      if (dates.length) await store().setJSON(`${key}/dates`, dates); else await store().delete(`${key}/dates`)
    }
    const map = await clientsMap()
    for (const c of people) if (c.email) map[c.email] = { ...(map[c.email] || {}), project: id, name: c.name }
    await store().setJSON("clients", map)
    await store().setJSON(`${key}/updated`, { at: now, by: me.email, section: "setup" })
    return json({ ok: true, project: rec })
  }

  // GET /api/portal/lead-feed-link (admin) -> the private feed address Claude's morning brief reads
  if (parts[0] === "lead-feed-link" && req.method === "GET") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    let f = (await store().get("leadFeed", { type: "json" })) as { token: string } | null
    if (!f) { f = { token: token() }; await store().setJSON("leadFeed", f) }
    return json({ link: `${SITE}/api/portal/lead-feed/${f.token}` })
  }

  // ---------- Leads (admin) ----------
  // GET /api/portal/leads                 -> all leads, newest first (website form leads arrive automatically)
  // POST /api/portal/leads {name,...}     -> add a lead by hand
  // PUT /api/portal/leads/:id {status, consult, note, project} -> update one
  // GET /api/portal/project-lead/:project (admin) -> the lead a project came from, for its Site survey box.
  // Projects set up directly (no lead) get a closed lead record ("Now a project") so the survey has a place to live.
  if (parts[0] === "project-lead" && parts[1] && req.method === "GET") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const pid = clean(parts[1]), reg = await registry(), rec = reg[pid]; if (!rec) return json({ error: "not-found" }, 404)
    const leads = ((await store().get("leads", { type: "json" })) || []) as any[]
    let l = leads.find((x) => x.project === pid)
    if (!l) {
      const c = (rec.clients || [])[0] as any
      l = { id: rid(), name: rec.name || pid, phone: "", email: String(c?.email || ""), address: String(rec.address || ""), message: "", source: "project", status: "project", project: pid, at: new Date().toISOString(), notes: [] }
      leads.unshift(l); await store().setJSON("leads", leads)
    }
    const survey = (await store().get(`survey/${l.id}`, { type: "json" })) as any
    return json({ lead: { id: l.id, name: l.name, project: pid }, survey: survey ? { updatedAt: survey.updatedAt, visitedAt: survey.visitedAt, room: survey.room, notes: !!survey.notes, recordings: (survey.recordings || []).length, people: survey.people || [] } : null })
  }

  if (parts[0] === "leads") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const STATUSES = ["new", "contacted", "consult", "owe", "ballpark", "followed", "signed", "paid", "project", "lost", "ghosted"]
    let leads = (await store().get("leads", { type: "json" })) as any[] | null
    if (!leads && !(await store().get("leadsSeeded", { type: "json" }))) { // first time: carry over the leads that were on the dashboard
      const t = new Date().toISOString()
      leads = [["Justin Loy", "new"], ["Thompson Primary Bath", "ballpark"], ["Charles Lee", "ballpark"], ["Laurie Bevelock", "consult"]]
        .map(([name, status], k) => ({ id: "seed" + k, name, phone: "", email: "", message: "", source: "manual", status, at: t, notes: [] }))
      await store().setJSON("leads", leads); await store().setJSON("leadsSeeded", { at: t })
    }
    leads = leads || []
    if (req.method === "GET" && !parts[1]) return json({ leads: leads.map(withNext) })
    if (req.method === "POST" && !parts[1]) {
      const b = await req.json().catch(() => ({})) as any
      const name = String(b.name || "").trim().slice(0, 120); if (!name) return json({ error: "name-required" }, 400)
      const lead = { id: rid(), name, phone: String(b.phone || "").slice(0, 40), email: String(b.email || "").trim().toLowerCase().slice(0, 150), address: String(b.address || "").trim().slice(0, 200), message: String(b.message || "").slice(0, 5000), source: "manual", status: "new", at: new Date().toISOString(), notes: [] }
      leads.unshift(lead); await store().setJSON("leads", leads); await syncLeadContact(lead); return json({ ok: true, lead: withNext(lead) })
    }
    // Lead page (admin): GET/PUT leads/:id/page, POST leads/:id/upload (concept picture), POST leads/:id/email {subject,text}
    if (parts[1] && parts[2]) {
      const l = leads.find((x) => x.id === parts[1]); if (!l) return json({ error: "not-found" }, 404)
      if (parts[2] === "page" && req.method === "GET") return json({ lead: withNext(l), page: (await store().get(`leadpage/${l.id}`, { type: "json" })) || null, draft: (await store().get(`leadpage-draft/${l.id}`, { type: "json" })) || null, track: (await store().get(`leadtrack/${l.id}`, { type: "json" })) || [] })
      if (parts[2] === "page" && req.method === "PUT") {
        const b = await req.json().catch(() => null) as any; if (!b || typeof b !== "object") return json({ error: "bad-json" }, 400)
        const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n)
        const page = { first: str(b.first, 60), type: str(b.type, 40) || "Kitchen", spaces: str(b.spaces, 120), stage: b.stage === "ballpark" ? "ballpark" : "consult", consult: str(b.consult, 40), length: str(b.length, 60),
          address: str(b.address, 200), who: str(b.who, 80), concept: clean(str(b.concept, 40)), walk: /^https?:\/\//i.test(str(b.walk, 500)) ? str(b.walk, 500) : "",
          scope: (Array.isArray(b.scope) ? b.scope : []).slice(0, 30).map((x: unknown) => str(x, 300)).filter(Boolean),
          factors: (Array.isArray(b.factors) ? b.factors : []).slice(0, 10).map((f: any) => ({ t: str(f?.t, 60), d: str(f?.d, 200) })).filter((f: any) => f.t),
          low: Number(b.low) || 0, high: Number(b.high) || 0, deposit: b.deposit === "" || b.deposit === undefined ? "" : Number(b.deposit) || 0,
          payUrl: /^https?:\/\//i.test(str(b.payUrl, 600)) ? str(b.payUrl, 600) : "", note: str(b.note, 1000), updatedAt: new Date().toISOString(), by: me.email }
        if (!l.pageKey) { l.pageKey = token(); await store().setJSON(`leadkey/${l.pageKey}`, { id: l.id }) }
        // Draft: saved for Ashley and Greg to review; the lead's page doesn't change until it's published.
        if (b.draft === true) {
          await store().setJSON(`leadpage-draft/${l.id}`, page)
          if (!l.draftKey) l.draftKey = token()
          await store().setJSON("leads", leads)
          return json({ ok: true, draft: page, lead: withNext(l), link: `${SITE}/portal/lead.html?k=${l.pageKey}`, draftLink: `${SITE}/portal/lead.html?k=${l.pageKey}&preview=1&d=${l.draftKey}` })
        }
        if (b.discardDraft === true) { await store().delete(`leadpage-draft/${l.id}`); return json({ ok: true, lead: withNext(l) }) }
        await store().setJSON(`leadpage/${l.id}`, page)
        await store().delete(`leadpage-draft/${l.id}`)   // publishing replaces any draft
        l.stage = page.stage; if (page.consult) l.consult = page.consult
        l.room = (page.type === "Multiple spaces" ? page.spaces : page.type).toLowerCase() || "project"
        if (page.stage === "consult" && page.consult && (l.status === "new" || l.status === "contacted")) setStatus(l, "consult")
        l.updatedAt = page.updatedAt; await store().setJSON("leads", leads)
        return json({ ok: true, lead: withNext(l), page, link: `${SITE}/portal/lead.html?k=${l.pageKey}` })
      }
      if (parts[2] === "upload" && req.method === "POST") {
        const body = await req.arrayBuffer(); if (!body.byteLength) return json({ error: "empty" }, 400); if (body.byteLength > MAX_FILE) return json({ error: "too-large" }, 413)
        const type = req.headers.get("content-type") || "image/jpeg"; if (!/^image\//.test(type)) return json({ error: "images-only" }, 415)
        const fid = rid(); await files().set(`lead-${l.id}/${fid}`, body, { metadata: { type, name: decodeURIComponent(req.headers.get("x-file-name") || "concept") } })
        return json({ ok: true, fid })
      }
      if (parts[2] === "email" && req.method === "POST") {
        const { subject, text, kind } = await req.json().catch(() => ({})) as any
        const subj = String(subject || "").trim().slice(0, 200), body = String(text || "").trim().slice(0, 10000)
        if (!subj || !body) return json({ error: "subject-and-text-required" }, 400)
        if (!l.email) return json({ error: "no-email" }, 409)
        const result = await sendToClient([l.email], subj, body, me.email)
        if (result.sent) {
          l.notes = [...(l.notes || []), { at: new Date().toISOString(), by: me.email, text: `Emailed: ${subj}` }]; l.emailedAt = new Date().toISOString()
          if (kind === "lead-ballpark" && ["new", "contacted", "consult", "owe"].includes(l.status)) setStatus(l, "ballpark")
          if (kind === "lead-follow" && l.status === "ballpark") setStatus(l, "followed")
          if (kind === "lead-checkin") l.steps = { ...(l.steps || {}), checkin: new Date().toISOString() }
          await store().setJSON("leads", leads)
        }
        return json({ ok: result.sent, ...result, lead: withNext(l) }, result.sent ? 200 : 502)
      }
      // Consult form (admin, filled in on a phone at the visit, often offline and synced later):
      // GET/PUT leads/:id/consult, POST leads/:id/consult-photo, GET leads/:id/consult-photo/:fid
      // The site survey (after the design deposit) works the same way: GET/PUT leads/:id/survey (photos and recordings share the routes above).
      const formKind = parts[2] === "survey" ? "survey" : "consult"
      if ((parts[2] === "consult" || parts[2] === "survey") && req.method === "GET") return json({ consult: (await store().get(`${formKind}/${l.id}`, { type: "json" })) || null })
      if ((parts[2] === "consult" || parts[2] === "survey") && req.method === "PUT") {
        const b = await req.json().catch(() => null) as any; if (!b || typeof b !== "object") return json({ error: "bad-json" }, 400)
        const raw = JSON.stringify(b.answers || {}); if (raw.length > 60_000) return json({ error: "too-large" }, 413)
        const before = ((await store().get(`${formKind}/${l.id}`, { type: "json" })) || null) as any
        // Ashley and Greg may each fill in the same visit on their own phone (often offline), so merge question by question:
        // each answer carries the time it was last changed, and the newer one wins. Photos from both phones are kept unless removed.
        const sent = JSON.parse(raw) as Record<string, unknown>, sentStamps = (b.stamps && typeof b.stamps === "object" ? b.stamps : {}) as Record<string, string>
        const fallback = String(b.updatedAt || new Date().toISOString())
        const answers: Record<string, unknown> = { ...(before?.answers || {}) }, stamps: Record<string, string> = { ...(before?.stamps || {}) }
        const newer = (k: string) => String(sentStamps[k] || fallback) >= String(stamps[k] || "")
        for (const k of Object.keys(sent)) if (newer(k)) { answers[k] = sent[k]; stamps[k] = String(sentStamps[k] || fallback) }
        let room = before?.room || "", visitedAt = before?.visitedAt || ""
        if (b.room && newer("room")) { room = String(b.room).slice(0, 40); stamps.room = String(sentStamps.room || fallback) }
        // Visits can cover several rooms ("room.<id>" answers, from either phone): the room line is rebuilt from all of them
        const roomEntries = Object.entries(answers).filter(([k, v]) => k.startsWith("room.") && v && typeof v === "object") as [string, any][]
        if (roomEntries.length) room = roomEntries.sort((x, y) => (String(x[1].at) < String(y[1].at) ? -1 : 1)).map(([, v]) => String(v.name || v.type || "")).filter(Boolean).join(" + ").slice(0, 200)
        if (b.visitedAt && newer("date")) { visitedAt = String(b.visitedAt).slice(0, 40); stamps.date = String(sentStamps.date || fallback) }
        const removed = [...new Set([...(before?.removed || []), ...(Array.isArray(b.removed) ? b.removed : []).map((x: unknown) => clean(String(x)))])].slice(-200)
        const photos: { fid: string; name: string }[] = []
        for (const p of [...(before?.photos || []), ...(Array.isArray(b.photos) ? b.photos : [])]) {
          const fid = clean(String(p?.fid || "")); if (fid && !removed.includes(fid) && !photos.some((x) => x.fid === fid)) photos.push({ fid, name: String(p?.name || "").slice(0, 120) })
        }
        // Recordings: one entry per recording, from either phone; pieces only ever grow, and "done"/"uploaded" never go back
        const recordings: any[] = (before?.recordings || []).map((r: any) => ({ ...r }))
        for (const r of (Array.isArray(b.recordings) ? b.recordings : []).slice(0, 20)) {
          const rid2 = clean(String(r?.rid || "")); if (!rid2) continue
          const cur = recordings.find((x) => x.rid === rid2), n = Math.min(Number(r.parts) || 0, 400)
          const next = { rid: rid2, name: String(r.name || "").slice(0, 120), mime: String(r.mime || "").slice(0, 60), seconds: Number(r.seconds) || 0, startedAt: String(r.startedAt || "").slice(0, 40),
            consentAt: String(r.consentAt || "").slice(0, 40), parts: Math.max(n, cur?.parts || 0), done: !!r.done || !!cur?.done, uploaded: !!r.uploaded || !!cur?.uploaded, by: cur?.by || me.email }
          if (cur) Object.assign(cur, next); else recordings.push(next)
        }
        const consult = { visitId: before?.visitId || String(b.visitId || "").slice(0, 40), room, answers, stamps, photos: photos.slice(0, 80), removed, visitedAt, recordings,
          notes: before?.notes || null, fromRecording: before?.fromRecording || [],
          by: me.email, people: [...new Set([...(before?.people || []), me.email])], updatedAt: new Date().toISOString(), firstSavedAt: before?.firstSavedAt || new Date().toISOString() }
        if (JSON.stringify(answers).length > 120_000) return json({ error: "too-large" }, 413)
        await store().setJSON(`${formKind}/${l.id}`, consult)
        if (!before) {
          l.notes = [...(l.notes || []), { at: consult.updatedAt, by: me.email, text: `${formKind === "survey" ? "Site survey" : "Consult form"} filled in${consult.room ? ` (${consult.room.toLowerCase()})` : ""}` }]
          if (formKind === "survey") l.surveyForm = consult.updatedAt; else l.consultForm = consult.updatedAt
          l.updatedAt = consult.updatedAt; await store().setJSON("leads", leads)
        }
        return json({ ok: true, consult })
      }
      if (parts[2] === "consult-photo" && req.method === "POST") {
        const body = await req.arrayBuffer(); if (!body.byteLength) return json({ error: "empty" }, 400); if (body.byteLength > MAX_FILE) return json({ error: "too-large" }, 413)
        const type = req.headers.get("content-type") || "image/jpeg"; if (!/^image\//.test(type)) return json({ error: "images-only" }, 415)
        const fid = "cp-" + rid(); await files().set(`lead-${l.id}/${fid}`, body, { metadata: { type, name: decodeURIComponent(req.headers.get("x-file-name") || "photo") } })
        return json({ ok: true, fid })
      }
      // Recordings upload in pieces (under 5 MB each): POST/GET leads/:id/consult-audio/:rid/:n
      if (parts[2] === "consult-audio" && parts[3] && parts[4] !== undefined && req.method === "POST") {
        const body = await req.arrayBuffer(); if (!body.byteLength) return json({ error: "empty" }, 400); if (body.byteLength > MAX_FILE) return json({ error: "too-large" }, 413)
        const n = Number(parts[4]); if (!Number.isInteger(n) || n < 0 || n > 400) return json({ error: "bad-part" }, 400)
        await files().set(`lead-${l.id}/au-${clean(parts[3])}-${n}`, body, { metadata: { type: req.headers.get("content-type") || "audio/mp4" } })
        return json({ ok: true })
      }
      if (parts[2] === "consult-audio" && parts[3] && parts[4] !== undefined && req.method === "GET") {
        const got = await files().getWithMetadata(`lead-${l.id}/au-${clean(parts[3])}-${Number(parts[4]) || 0}`, { type: "arrayBuffer" }); if (!got) return json({ error: "not-found" }, 404)
        return new Response(got.data as ArrayBuffer, { headers: { "Content-Type": String((got.metadata as any)?.type || "audio/mp4"), "Cache-Control": "private, max-age=86400" } })
      }
      if (parts[2] === "consult-photo" && parts[3] && req.method === "GET") {
        const got = await files().getWithMetadata(`lead-${l.id}/${clean(parts[3])}`, { type: "arrayBuffer" }); if (!got) return json({ error: "not-found" }, 404)
        return new Response(got.data as ArrayBuffer, { headers: { "Content-Type": String((got.metadata as any)?.type || "image/jpeg"), "Cache-Control": "private, max-age=86400" } })
      }
      return json({ error: "method" }, 405)
    }
    if (req.method === "PUT" && parts[1]) {
      const l = leads.find((x) => x.id === parts[1]); if (!l) return json({ error: "not-found" }, 404)
      const b = await req.json().catch(() => ({})) as any
      if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return json({ error: "bad-status" }, 400); setStatus(l, b.status) }
      if (b.step && ["spam", "follow", "checkin"].includes(b.step)) {
        const how = b.how === "text" ? " by text" : b.how === "call" ? " by phone" : ""
        l.notes = [...(l.notes || []), { at: new Date().toISOString(), by: me.email, text: ({ spam: "Texted them to check spam", follow: "Followed up on the ballpark" + how, checkin: "Checked in again" + how } as Record<string, string>)[b.step] }]
        if (b.step === "follow") setStatus(l, "followed")
        else l.steps = { ...(l.steps || {}), [b.step]: new Date().toISOString() }
      }
      if (b.consult !== undefined) l.consult = String(b.consult || "").slice(0, 40)
      if (b.project !== undefined) l.project = clean(String(b.project || ""))
      for (const k of ["name", "phone", "email", "address"]) if (b[k] !== undefined) l[k] = String(b[k]).trim().slice(0, 150)
      if (b.note) l.notes = [...(l.notes || []), { at: new Date().toISOString(), by: me.email, text: String(b.note).slice(0, 2000) }]
      l.updatedAt = new Date().toISOString()
      await store().setJSON("leads", leads)
      if (["name", "phone", "email", "address", "project"].some((k) => b[k] !== undefined) || b.status === "project") await syncLeadContact(l)
      return json({ ok: true, lead: withNext(l) })
    }
    if (req.method === "DELETE" && parts[1]) {
      const gone = leads.find((x) => x.id === parts[1])
      const left = leads.filter((x) => x.id !== parts[1]); if (left.length === leads.length) return json({ error: "not-found" }, 404)
      if (gone?.pageKey) await store().delete(`leadkey/${gone.pageKey}`)
      await store().delete(`leadpage/${parts[1]}`); await store().delete(`consult/${parts[1]}`); await store().delete(`survey/${parts[1]}`)
      await store().setJSON("leads", left); return json({ ok: true })
    }
    return json({ error: "method" }, 405)
  }

  // DELETE /api/portal/projects/:id  { confirm: id }  (admin) -> take a project out of the portal (its data and client access).
  // Sign-in accounts are left in Netlify Identity; without a project they can't see anything.
  if (parts[0] === "projects" && parts[1] && req.method === "DELETE") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const id = clean(parts[1]); const { confirm } = await req.json().catch(() => ({}))
    if (!id || confirm !== id || id === "company") return json({ error: "confirm-with-project-id" }, 400)
    const reg = await registry(); delete reg[id]; await store().setJSON("projects", reg)
    const map = await clientsMap(); for (const [e, c] of Object.entries(map)) if ((c as any).project === id) delete map[e]
    await store().setJSON("clients", map)
    const { blobs } = await store().list({ prefix: `project/${id}/` }); await Promise.all(blobs.map((b) => store().delete(b.key)))
    const f = await files().list({ prefix: `${id}/` }); await Promise.all(f.blobs.map((b) => files().delete(b.key)))
    return json({ ok: true, removed: blobs.length, files: f.blobs.length })
  }

  // POST /api/portal/invite-email  { project, email, subject, text }  (admin) -> branded invite with a choose-password link
  if (parts[0] === "invite-email" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const b = await req.json().catch(() => ({})) as any
    const project = clean(String(b.project || "")), email = String(b.email || "").trim().toLowerCase()
    const reg = await registry(), p = reg[project]
    const person = p?.clients.find((c) => c.email === email)
    if (!p || !person) return json({ error: "not-a-client-of-this-project" }, 400)
    const subject = String(b.subject || "").trim().slice(0, 200), text = String(b.text || "").slice(0, 10000)
    if (!subject || !text.includes("{link}")) return json({ error: "subject-and-link-required" }, 400)
    if (!Netlify.env.get("RESEND_API_KEY")) return json({ error: "email-not-set-up" }, 409)
    await ensureUser(email, person.name || "")
    const tk = token(), exp = new Date(Date.now() + SETUP_DAYS * 864e5).toISOString()
    await store().setJSON(`setup/${tk}`, { email, project, exp, by: me.email, at: new Date().toISOString() })
    const link = `${SITE}/portal/login.html#setup=${tk}`
    const first = (person.name || "").split(" ")[0] || "there"
    const result = await sendToClient([email], subject, text.replace(/\{link\}/g, link).replace(/\{first\}/g, first), me.email)
    if (!result.sent) return json({ ok: false, ...result }, 502)
    const map = await clientsMap(); map[email] = { ...(map[email] || {}), project, name: person.name, invitedAt: new Date().toISOString(), invitedBy: me.email }
    await store().setJSON("clients", map)
    const log = ((await store().get(`project/${project}/emailLog`, { type: "json" })) || []) as unknown[]
    log.push({ at: new Date().toISOString(), by: me.email, kind: "invite", to: [email], subject, sent: true }); await store().setJSON(`project/${project}/emailLog`, log.slice(-200))
    return json({ ok: true, to: email, expires: exp })
  }

  // /api/portal/project/:id[/...]
  if (parts[0] === "project" && parts[1]) {
    const id = clean(parts[1])
    if (me.role !== "admin" && me.project !== id) return json({ error: "forbidden" }, 403)
    const isAdmin = me.role === "admin"
    const key = `project/${id}`
    const get = (section: string) => store().get(`${key}/${section}`, { type: "json" }) as Promise<any>
    const touch = (section: string) => store().setJSON(`${key}/updated`, { at: new Date().toISOString(), by: me.email, section })

    // GET /api/portal/project/:id  -> every section this person may see
    if (req.method === "GET" && !parts[2]) {
      const doc: Record<string, unknown> = { id }
      const { blobs } = await store().list({ prefix: key + "/" })
      await Promise.all(blobs.map(async (b) => {
        const section = b.key.slice(key.length + 1)
        if (!isAdmin && !CLIENT_READ.includes(section)) return
        const v = await store().get(b.key, { type: "json" })
        if (v !== null) doc[section] = v
      }))
      if (!isAdmin) {
        doc.boards = boardsForClient(doc.boards, await get("orders"), doc.choices)
        for (const s of ["dates", "files", "invoices"]) {   // items Ashley switched to Hidden never reach the client
          if (Array.isArray(doc[s])) { const shown = (doc[s] as any[]).filter((x) => x && x.show !== false); if (shown.length) doc[s] = shown; else delete doc[s] }
        }
        const c = doc.contract as { status?: string } | undefined
        if (c && c.status !== "sent" && c.status !== "signed") delete doc.contract
        const est = estimateForClient(doc.estimate, doc.visibility)
        if (est) doc.estimate = est; else delete doc.estimate
        const rq = doc.estimateRequests as { approved?: { total?: number } } | undefined
        if (rq?.approved && est?.status !== "shared") delete rq.approved.total   // no price while the estimate is hidden
        await logActivity(id, me.name || me.email, [{ text: "Opened the portal", view: true }])
      }
      return json(doc)
    }

    // POST /api/portal/project/:id/sign  { name, agree }  -> the homeowner signs the contract
    if (req.method === "POST" && parts[2] === "sign") {
      if (me.role !== "client") return json({ error: "only-the-homeowner-signs" }, 403)
      const { name, agree } = await req.json().catch(() => ({}))
      const typed = String(name || "").trim().slice(0, 120)
      if (!typed || agree !== true) return json({ error: "name-and-agreement-required" }, 400)
      const contract = await get("contract")
      if (!contract || contract.status !== "sent") return json({ error: "nothing-to-sign" }, 409)
      if (await get("contractSignature")) return json({ error: "already-signed" }, 409)
      const now = new Date()
      const sig = {
        name: typed, email: me.email, date: easternDate(now), stamp: easternStamp(now), at: now.toISOString(),
        ip: context.ip || "", agent: (req.headers.get("user-agent") || "").slice(0, 200),
        terms: await fingerprint(contract.f || contract),
      }
      await store().setJSON(`${key}/contractSignature`, sig)
      await store().setJSON(`${key}/contract`, { ...contract, status: "signed" })
      await touch("contractSignature")
      await noticeToOwner(context, `Contract signed: ${typed}`, `${typed} (${me.email}) signed the contract for project "${id}" on ${sig.stamp}.\n\nThe terms are now locked.`, me.email)
      return json({ ok: true, signature: sig })
    }

    // POST /api/portal/project/:id/estimate-approve  { name, agree }  -> the homeowner approves the estimate.
    // The project moves to 04 · Agreement & Selections: contract and deposit next; once the deposit is paid, the site survey and design talk.
    if (req.method === "POST" && parts[2] === "estimate-approve") {
      if (me.role !== "client") return json({ error: "only-the-homeowner-approves" }, 403)
      const { name, agree } = await req.json().catch(() => ({}))
      const typed = String(name || "").trim().slice(0, 120)
      if (!typed || agree !== true) return json({ error: "name-and-agreement-required" }, 400)
      const est = await get("estimate")
      if (!partsShown(est, await get("visibility")).estimate) return json({ error: "nothing-to-approve" }, 409)
      const reqs = (await get("estimateRequests")) || {}
      if (reqs.approved) return json({ error: "already-approved" }, 409)
      const pending = Object.values((reqs.items || {}) as Record<string, any>).filter((x) => x && x.remove).length
      if (pending) return json({ error: "removals-pending" }, 409)
      const now = new Date()
      const items = (Array.isArray(est.items) ? est.items : []).filter((x: any) => !x.removed)
      const total = items.reduce((s: number, x: any) => s + (Number(x.price) || 0), 0)
      reqs.approved = { name: typed, email: me.email, at: now.toISOString(), stamp: easternStamp(now), total, version: est.updatedAt || "", ip: context.ip || "" }
      await store().setJSON(`${key}/estimateRequests`, reqs)
      const NEXT = "04 \u00b7 Agreement & Selections"
      const meta = (await get("meta")) || {}
      if ((parseInt(String(meta.phase || "").slice(0, 2), 10) || 0) < 4) {
        await store().setJSON(`${key}/meta`, { ...meta, phase: NEXT })
        const reg = await registry(); if (reg[id]) { reg[id] = { ...reg[id], phase: NEXT, updatedAt: now.toISOString() }; await store().setJSON("projects", reg) }
      }
      await touch("estimateRequests")
      await noticeToOwner(context, `Estimate approved: ${typed}`, `${typed} (${me.email}) approved the design & estimate for "${meta.name || id}" on ${reqs.approved.stamp}${total ? ` (line items total $${total.toLocaleString("en-US")})` : ""}.\n\nThe project is now in Agreement & Selections. Next: send the build contract and collect the deposit. Once the deposit is paid, schedule the site survey to talk through the design (their design notes are on the Design page).\n\nSee it: ${SITE}/portal/admin-estimate.html?project=${id}`, me.email)
      return json({ ok: true, approved: reqs.approved, phase: NEXT })
    }

    // POST /api/portal/project/:id/messages  { text }  -> add a message to the thread
    if (req.method === "POST" && parts[2] === "messages") {
      const { text, topic, board, link, note } = await req.json().catch(() => ({}))
      const t = String(text || "").trim().slice(0, 5000)
      if (!t) return json({ error: "empty" }, 400)
      const list = ((await get("messages")) || []) as unknown[]
      const msg = { id: rid(), from: isAdmin ? "admin" : "client", email: me.email, name: me.name || me.email.split("@")[0], topic: String(topic || "").slice(0, 60), text: t, at: new Date().toISOString() } as Record<string, unknown>
      // A "Send me a link" suggestion from a selection board: remember which board, so it shows under that board for Ashley.
      if (board) { msg.board = String(board).replace(/[^a-z0-9-]/gi, "").slice(0, 80); if (/^https?:\/\/\S+$/i.test(String(link || ""))) msg.link = String(link).slice(0, 1000); if (note) msg.note = String(note).slice(0, 2000) }
      list.push(msg)
      await store().setJSON(`${key}/messages`, list)
      await touch("messages")
      if (!isAdmin) await noticeToOwner(context, `New message from ${msg.name}${msg.topic ? " (" + msg.topic + ")" : ""}`, `${msg.name} wrote:\n\n${t}\n\nReply in the portal: ${SITE}/portal/admin-messages.html`, me.email)
      return json({ ok: true, message: msg, messages: list })
    }

    // POST /api/portal/project/:id/upload  (raw file body, X-File-Name header)
    if (req.method === "POST" && parts[2] === "upload") {
      const buf = await req.arrayBuffer()
      if (!buf.byteLength) return json({ error: "empty" }, 400)
      if (buf.byteLength > MAX_FILE) return json({ error: "too-large", max: MAX_FILE }, 413)
      const name = decodeURIComponent(req.headers.get("x-file-name") || "file").replace(/[\\/]/g, "_").slice(0, 150)
      const type = (req.headers.get("content-type") || "application/octet-stream").slice(0, 100)
      const fid = rid()
      const meta = { id: fid, name, type, size: buf.byteLength, by: me.email, role: me.role, at: new Date().toISOString() }
      await files().set(`${id}/${fid}`, buf, { metadata: meta })
      return json({ ok: true, file: { ...meta, url: `/api/portal/project/${id}/file/${fid}` } })
    }

    // GET /api/portal/project/:id/file/:fid  -> the uploaded file
    if (req.method === "GET" && parts[2] === "file" && parts[3]) {
      const fid = clean(parts[3])
      const r = await files().getWithMetadata(`${id}/${fid}`, { type: "arrayBuffer" })
      if (!r) return json({ error: "not-found" }, 404)
      const m = r.metadata as { name?: string; type?: string }
      return new Response(r.data, { headers: {
        "Content-Type": m.type || "application/octet-stream",
        // Header values must be plain ASCII: a Mac screenshot name has a special space before AM/PM that broke this (500).
        "Content-Disposition": `inline; filename="${String(m.name || "file").replace(/[^\x20-\x7e]/g, " ").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(String(m.name || "file"))}`,
        "Cache-Control": "private, max-age=3600",
      } })
    }

    // GET /api/portal/project/:id/recipients  (admin) -> who client emails go to
    if (req.method === "GET" && parts[2] === "recipients") {
      if (!isAdmin) return json({ error: "forbidden" }, 403)
      return json({ recipients: await recipients(id), emailReady: !!Netlify.env.get("RESEND_API_KEY") })
    }

    // POST /api/portal/project/:id/notify  { kind, subject, text }  (admin) -> email the project's client(s), after Ashley previewed it
    if (req.method === "POST" && parts[2] === "notify") {
      if (!isAdmin) return json({ error: "forbidden" }, 403)
      const { kind, subject, text } = await req.json().catch(() => ({}))
      const subj = String(subject || "").trim().slice(0, 200), body = String(text || "").trim().slice(0, 10000)
      if (!subj || !body) return json({ error: "subject-and-text-required" }, 400)
      const to = (await recipients(id)).map((r) => r.email)
      if (!to.length) return json({ error: "no-client-invited" }, 409)
      const result = await sendToClient(to, subj, body, me.email)
      const log = ((await get("emailLog")) || []) as unknown[]
      log.push({ at: new Date().toISOString(), by: me.email, kind: String(kind || ""), to, subject: subj, ...result })
      await store().setJSON(`${key}/emailLog`, log.slice(-200))
      return json({ ok: result.sent, ...result, to }, result.sent ? 200 : 502)
    }

    // PUT /api/portal/project/:id/:section
    if (req.method === "PUT" && parts[2]) {
      const section = parts[2]
      const allowed = isAdmin ? ADMIN_WRITE : CLIENT_WRITE
      if (!allowed.includes(section)) return json({ error: "forbidden-section" }, 403)
      const body = await req.text()
      if (body.length > 400_000) return json({ error: "too-large" }, 413)
      let value: any
      try { value = JSON.parse(body) } catch { return json({ error: "bad-json" }, 400) }

      if (section === "contract") {
        const signed = await get("contractSignature")
        if (signed && value !== null) {
          // Once the homeowner signs, the terms are locked. The page may still save its copy; keep the signed status.
          const current = await get("contract")
          if (current && JSON.stringify(current.f) === JSON.stringify(value.f)) return json({ ok: true, locked: true })
          return json({ error: "signed-contract-is-locked" }, 409)
        }
        if (value === null) await store().delete(`${key}/contractSignature`) // voiding the contract voids its signature
        else if (value.status === "signed") value.status = "sent"             // only a real signature can mark it signed
      }

      const before = !isAdmin && ["choices", "clientFiles", "clientDates", "estimateRequests"].includes(section) ? await get(section) : null
      if (section === "estimateRequests") {
        const prev = (await get("estimateRequests")) || {}
        if (!value || typeof value !== "object") value = {}
        // only POST estimate-approve records an approval; an admin can clear it (resetApproval) after revising the estimate
        if (prev.approved && !(isAdmin && value.resetApproval === true)) value.approved = prev.approved; else delete value.approved
        delete value.resetApproval
        if (!isAdmin && value.items && typeof value.items === "object") {                 // a client can't mark their own request approved/declined
          for (const [k, v] of Object.entries(value.items as Record<string, any>)) { if (v && typeof v === "object") { const p = (prev.items || {})[k] || {}; if (v.remove) delete v.declined; else if (p.declined) v.declined = p.declined } }
        }
      }
      if (!isAdmin && section === "choices") { // a locked (or ordered) selection can't be changed or cleared by the client
        const prev = before || {}, next = value && typeof value === "object" ? value : {}
        const boards = await get("boards")
        for (const id of lockedBoards(boards, await get("orders"))) { if (prev[id] !== undefined) next[id] = prev[id]; else delete next[id] }
        for (const b of (Array.isArray(boards) ? boards : []) as Board[]) {   // keep only real items and whole quantities from 1 to 999
          if (!b || !b.many || !next[b.id] || typeof next[b.id] !== "object") continue
          const picks = picksOf(b, next[b.id])
          if (picks.length) next[b.id] = Object.fromEntries(picks.map((p) => [p.o.id, p.qty])); else delete next[b.id]
        }
        value = next
      }
      if (value === null) await store().delete(`${key}/${section}`)
      else await store().setJSON(`${key}/${section}`, value)
      await touch(section)
      if (!isAdmin) await clientChangeNotice(context, id, section, before, value, me, get)
      if (section === "choices") return json({ ok: true, over: manyOver(await get("boards"), value) })
      return json({ ok: true })
    }
    return json({ error: "method" }, 405)
  }

  // POST /api/portal/test-email  (admins only) -> one test notice to Ashley's inbox, nobody else
  if (parts[0] === "test-email" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const r = await sendEmail([owner()], "Portal email test", `This is a test from your client portal, sent by ${me.email}.\n\nIf you're reading this, email notices are working. Client activity (messages, signatures, selections, uploads and dates) will now email you here.`)
    return json({ to: owner(), ...r }, r.sent ? 200 : 502)
  }

  // POST /api/portal/invite  { email, name, project }  (admins only)
  if (parts[0] === "invite" && req.method === "POST") {
    if (me.role !== "admin") return json({ error: "forbidden" }, 403)
    const { email, name, project } = await req.json()
    const e = String(email || "").trim().toLowerCase()
    const p = clean(String(project || ""))
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || !p) return json({ error: "bad-input" }, 400)
    const clients = ((await store().get("clients", { type: "json" })) || {}) as Record<string, unknown>
    clients[e] = { project: p, name: String(name || ""), invitedBy: me.email, invitedAt: new Date().toISOString() }
    await store().setJSON("clients", clients)
    const cfg = getIdentityConfig() as { url: string; token?: string } | null
    if (!cfg?.token) return json({ ok: true, invited: false, note: "Saved. Send the invite from the Netlify Identity page." })
    const r = await fetch(`${cfg.url}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify({ email: e, data: { full_name: String(name || "") } }),
    })
    return json({ ok: true, invited: r.ok, status: r.status })
  }

  return json({ error: "not-found" }, 404)
}

export const config: Config = { path: "/api/portal/*" }
