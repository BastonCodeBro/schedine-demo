// Email di CombiBet: un unico modello grafico (colori del logo, card bianca come nel sito) e l'invio con Brevo.
// Solo tabelle e stili in linea: e' l'unico modo per avere la stessa grafica in Gmail, Outlook, Apple Mail e app.
// Provato in Gmail (30/11/2026): con un riquadro che mette in evidenza una cifra in euro, un elenco di vantaggi con
// emoji o un'emoji nell'oggetto l'email finisce in Promozioni; senza, la conferma arriva in Aggiornamenti.
// Per le email di servizio usare quindi solo titolo, testo, pulsante e note.

export const SITE_URL = "https://bastoncodebro.github.io/schedine-demo/";
const LOGO_URL = `${SITE_URL}icons/icon-192.png`;
const PRIVACY_URL = `${SITE_URL}privacy.html`;

const C = {
  bg: "#f4f5f7", card: "#ffffff", ink: "#11141a", ink2: "#3a414d", muted: "#5d6573", line: "#e2e5ea",
  indigo: "#4f46e5", violet: "#7c3aed", green: "#10b981", won: "#047857", wonBg: "#ecfdf5", wonLine: "#a7f3d0",
  soft: "#eef2ff",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface EmailParts {
  preheader: string;          // anteprima mostrata accanto all'oggetto nella casella
  badge?: string;             // etichetta sopra il titolo
  title: string;
  intro: string;              // HTML gia' sicuro
  highlight?: { big: string; small: string };   // riquadro verde (es. bonus)
  cta?: { label: string; url: string };
  features?: { icon: string; title: string; text: string }[];
  fallbackLink?: string;      // indirizzo da copiare se il pulsante non funziona
  notes?: string[];           // righe piccole in fondo alla card (HTML gia' sicuro)
  footerReason: string;       // perche' si riceve l'email
}

/** Pulsante "a prova di client": tabella con sfondo pieno e sfumatura dove supportata. */
function button(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto">
<tr><td align="center" bgcolor="${C.indigo}" style="border-radius:14px;background:${C.indigo};background-image:linear-gradient(135deg,${C.indigo} 0%,${C.violet} 100%);box-shadow:0 6px 18px rgba(79,70,229,.28)">
<a href="${esc(url)}" target="_blank" style="display:inline-block;padding:16px 34px;font-family:${FONT};font-size:16px;font-weight:700;line-height:20px;color:#ffffff;text-decoration:none;border-radius:14px">${esc(label)}&nbsp;&nbsp;&rarr;</a>
</td></tr></table>`;
}

export function renderEmail(p: EmailParts): string {
  const badge = p.badge
    ? `<tr><td style="padding:0 0 14px"><span style="display:inline-block;padding:6px 12px;border-radius:999px;background:${C.soft};color:${C.indigo};font-size:12px;font-weight:700;letter-spacing:.3px;text-transform:uppercase">${esc(p.badge)}</span></td></tr>`
    : "";
  const highlight = p.highlight
    ? `<tr><td style="padding:22px 0 4px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.wonBg};border:1px solid ${C.wonLine};border-radius:16px">
<tr><td align="center" style="padding:18px 16px">
<div style="font-size:34px;line-height:38px;font-weight:800;color:${C.won};letter-spacing:-.5px">${esc(p.highlight.big)}</div>
<div style="padding-top:4px;font-size:14px;line-height:20px;color:${C.won};font-weight:600">${esc(p.highlight.small)}</div>
</td></tr></table></td></tr>`
    : "";
  const cta = p.cta ? `<tr><td align="center" style="padding:26px 0 6px">${button(p.cta.label, p.cta.url)}</td></tr>` : "";
  const features = p.features?.length
    ? `<tr><td style="padding:26px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.line}">
${p.features.map((f) => `<tr>
<td width="48" valign="top" style="padding:16px 0 0"><div style="width:38px;height:38px;border-radius:12px;background:${C.soft};text-align:center;line-height:38px;font-size:19px">${f.icon}</div></td>
<td valign="top" style="padding:16px 0 0 4px"><div style="font-size:15px;line-height:20px;font-weight:700;color:${C.ink}">${esc(f.title)}</div>
<div style="padding-top:2px;font-size:14px;line-height:20px;color:${C.muted}">${esc(f.text)}</div></td></tr>`).join("")}
</table></td></tr>`
    : "";
  const fallback = p.fallbackLink
    ? `<tr><td style="padding:24px 0 0;font-size:13px;line-height:19px;color:${C.muted}">Se il pulsante non funziona, copia questo indirizzo nel browser:<br>
<a href="${esc(p.fallbackLink)}" style="color:${C.indigo};word-break:break-all;text-decoration:underline">${esc(p.fallbackLink)}</a></td></tr>`
    : "";
  const notes = (p.notes || []).map((n) =>
    `<tr><td style="padding:12px 0 0;font-size:13px;line-height:19px;color:${C.muted}">${n}</td></tr>`).join("");

  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>${esc(p.title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(p.preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg}">
<tr><td align="center" style="padding:32px 14px 40px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px">

<tr><td align="center" style="padding:0 0 22px">
<a href="${SITE_URL}" target="_blank" style="text-decoration:none">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><img src="${LOGO_URL}" width="42" height="42" alt="" style="display:block;border:0;border-radius:11px"></td>
<td valign="middle" style="padding-left:10px;font-family:${FONT};font-size:23px;font-weight:800;letter-spacing:-.4px;color:${C.ink}">Combi<span style="color:${C.indigo}">Bet</span></td>
</tr></table></a></td></tr>

<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:22px;overflow:hidden;box-shadow:0 10px 30px rgba(17,20,26,.06)">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td height="6" bgcolor="${C.indigo}" style="height:6px;line-height:6px;font-size:0;background:${C.indigo};background-image:linear-gradient(90deg,${C.indigo} 0%,${C.violet} 52%,${C.green} 100%);border-radius:22px 22px 0 0">&nbsp;</td></tr>
<tr><td style="padding:34px 34px 32px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${badge}
<tr><td style="font-size:26px;line-height:32px;font-weight:800;letter-spacing:-.4px;color:${C.ink}">${esc(p.title)}</td></tr>
<tr><td style="padding:12px 0 0;font-size:16px;line-height:24px;color:${C.ink2}">${p.intro}</td></tr>
${highlight}${cta}${features}${fallback}${notes}
</table></td></tr></table></td></tr>

<tr><td align="center" style="padding:24px 20px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted}">
<a href="${SITE_URL}" style="color:${C.ink2};font-weight:700;text-decoration:none">Apri CombiBet</a>
&nbsp;&middot;&nbsp;<a href="${PRIVACY_URL}" style="color:${C.ink2};font-weight:700;text-decoration:none">Privacy</a><br>
<span style="display:inline-block;padding-top:8px">${esc(p.footerReason)}</span><br>
<span style="display:inline-block;padding-top:6px">CombiBet &egrave; un gioco dimostrativo con denaro virtuale: nessuna scommessa reale, vietato ai minori di 18 anni.</span>
</td></tr>

</table></td></tr></table></body></html>`;
}

/** Invio con Brevo (piano gratuito). Ritorna true se Brevo ha accettato l'email. */
export async function sendBrevoEmail(opts: {
  apiKey: string; from: string; to: string; subject: string; html: string; text: string; tag: string;
}): Promise<boolean> {
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": opts.apiKey, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        sender: { name: "CombiBet", email: opts.from },
        to: [{ email: opts.to }],
        subject: opts.subject,
        htmlContent: opts.html,
        textContent: opts.text,
        tags: [opts.tag],
      }),
    });
    if (!r.ok) console.error("brevo error:", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (e) {
    console.error("brevo fetch error:", e);
    return false;
  }
}

/** Email di conferma della registrazione. */
export function confirmEmail(username: string, link: string): { subject: string; html: string; text: string } {
  const html = renderEmail({
    preheader: "Conferma il tuo indirizzo email per attivare il tuo account CombiBet.",
    title: `Ciao ${username}, conferma la tua email`,
    intro: `Benvenuto su <strong style="color:${C.ink}">CombiBet</strong>! Conferma il tuo indirizzo per attivare l'account e ` +
      `iniziare a giocare con il tuo saldo virtuale di benvenuto.`,
    cta: { label: "Conferma la mia email", url: link },
    fallbackLink: link,
    notes: [
      "Il link vale per poco tempo: se è scaduto, registrati di nuovo con la stessa email e te ne mandiamo uno nuovo.",
      "Non sei stato tu? Ignora questa email: senza conferma l'account viene cancellato da solo dopo 2 giorni.",
    ],
    footerReason: "Ricevi questa email perché questo indirizzo è stato usato per registrarsi su CombiBet.",
  });
  const text = `Ciao ${username}, benvenuto su CombiBet!\n\n` +
    `Conferma la tua email per attivare l'account e ricevere 1.000 € virtuali:\n${link}\n\n` +
    `Se il link e' scaduto registrati di nuovo con la stessa email. Se non sei stato tu, ignora questa email: ` +
    `senza conferma l'account viene cancellato dopo 2 giorni.\n\nCombiBet - gioco dimostrativo con denaro virtuale, vietato ai minori di 18 anni.`;
  return { subject: "Conferma la tua email su CombiBet", html, text };
}
