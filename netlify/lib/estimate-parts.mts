// The design (plans) and the estimate (lines, prices, link, PDF) are saved in one record but shown to the client separately.
// Projects shared before the two were split have no designStatus: there, "shared" meant both, and the old
// "Design & estimate" switch (visibility.estimate) hid both. Same rules as SREst.parts() in portal/estimate-data.js.
export function partsShown(est: any, visibility: any): { design: boolean; estimate: boolean } {
  const on = !!est && est.status === "shared"
  if (est && est.designStatus) return { design: est.designStatus === "shared", estimate: on }
  const both = on && !(visibility && visibility.estimate)
  return { design: both, estimate: both }
}

// The client's copy: only the parts they may see. What's hidden is left out entirely, not just covered up on the page.
export function estimateForClient(est: any, visibility: any): any | null {
  const p = partsShown(est, visibility)
  if (!p.design && !p.estimate) return null
  const out: any = { status: p.estimate ? "shared" : "draft", designStatus: p.design ? "shared" : "draft", updatedAt: est.updatedAt || "", plans: [], items: [] }
  if (p.design) { out.plans = est.plans || []; out.cover = est.cover }
  if (p.estimate) { out.items = est.items || []; out.intro = est.intro || ""; out.qbLink = est.qbLink || ""; out.pdf = est.pdf || null }
  return out
}
