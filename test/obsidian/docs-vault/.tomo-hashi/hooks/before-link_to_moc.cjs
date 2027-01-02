// Docs screenshot gate (MiYo Tomo Hashi spec 008, ADR-9) — demo vault only.
// Holds each link_to_moc action while window.__hashiDocGate.held is true, so the screenshot
// runner can capture the executor mid-run; passes straight through when no gate is held.
module.exports = async function () {
	const host = typeof window !== "undefined" ? window : globalThis;
	const gate = host.__hashiDocGate;
	if (gate === undefined || gate === null || gate.held !== true) return undefined;
	gate.reached = true;
	const giveUpAt = Date.now() + 25000;
	while (gate.held === true && Date.now() < giveUpAt) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return undefined;
};
