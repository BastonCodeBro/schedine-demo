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
  indigo: "#4f46e5", violet: "#7c3aed", green: "#10b981",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface EmailParts {
  preheader: string;          // anteprima mostrata accanto all'oggetto nella casella
  title: string;
  intro: string;              // HTML gia' sicuro
  cta?: { label: string; url: string };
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
  const cta = p.cta ? `<tr><td align="center" style="padding:26px 0 6px">${button(p.cta.label, p.cta.url)}</td></tr>` : "";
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
<tr><td style="font-size:26px;line-height:32px;font-weight:800;letter-spacing:-.4px;color:${C.ink}">${esc(p.title)}</td></tr>
<tr><td style="padding:12px 0 0;font-size:16px;line-height:24px;color:${C.ink2}">${p.intro}</td></tr>
${cta}${fallback}${notes}
</table></td></tr></table></td></tr>

<tr><td align="center" style="padding:24px 20px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted}">
<a href="${SITE_URL}" style="color:${C.ink2};font-weight:700;text-decoration:none">Apri CombiBet</a>
&nbsp;&middot;&nbsp;<a href="${PRIVACY_URL}" style="color:${C.ink2};font-weight:700;text-decoration:none">Privacy</a><br>
<span style="display:inline-block;padding-top:8px">${esc(p.footerReason)}</span><br>
<span style="display:inline-block;padding-top:6px">CombiBet &egrave; un gioco dimostrativo con denaro virtuale: nessuna scommessa reale, vietato ai minori di 18 anni.</span>
</td></tr>

</table></td></tr></table></body></html>`;
}

/** Invio con Brevo (piano gratuito). Ritorna true se Brevo ha accettato l'email (1 retry su 5xx/rete). */
export async function sendBrevoEmail(opts: {
  apiKey: string; from: string; to: string; subject: string; html: string; text: string; tag: string;
}): Promise<boolean> {
  const payload = JSON.stringify({
    sender: { name: "CombiBet", email: opts.from },
    to: [{ email: opts.to }],
    subject: opts.subject,
    htmlContent: opts.html,
    textContent: opts.text,
    tags: [opts.tag],
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: { "api-key": opts.apiKey, "Content-Type": "application/json", "Accept": "application/json" },
        body: payload,
      });
      if (r.ok) {
        await r.body?.cancel();
        return true;
      }
      console.error("brevo error:", r.status, (await r.text()).slice(0, 300));
      if (r.status < 500 || attempt === 1) return false;
    } catch (e) {
      console.error("brevo fetch error:", e);
      if (attempt === 1) return false;
    }
    await new Promise((res) => setTimeout(res, 600));
  }
  return false;
}

export interface EmailContent { subject: string; html: string; text: string }

const TEXT_FOOTER = "\n\nCombiBet - gioco dimostrativo con denaro virtuale, vietato ai minori di 18 anni.";
const hello = (username: string) => username ? `Ciao ${username}` : "Ciao";

/** Email di conferma della registrazione. */
export function confirmEmail(username: string, link: string, bonus = 1000): EmailContent {
  const safeBonus = Number.isFinite(bonus) && bonus >= 0 ? Math.round(bonus) : 1000;
  const bonusTxt = String(safeBonus).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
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
    `Conferma la tua email per attivare l'account e ricevere ${bonusTxt} € virtuali:\n${link}\n\n` +
    `Se il link e' scaduto registrati di nuovo con la stessa email. Se non sei stato tu, ignora questa email: ` +
    `senza conferma l'account viene cancellato dopo 2 giorni.\n\nCombiBet - gioco dimostrativo con denaro virtuale, vietato ai minori di 18 anni.`;
  return { subject: "Conferma la tua email su CombiBet", html, text };
}

/** «Password dimenticata»: il link per sceglierne una nuova. */
export function recoveryEmail(username: string, link: string): EmailContent {
  const html = renderEmail({
    preheader: "Apri il link per scegliere una nuova password.",
    title: `${hello(username)}, scegli una nuova password`,
    intro: `Abbiamo ricevuto la richiesta di cambiare la password del tuo account <strong style="color:${C.ink}">CombiBet</strong>. ` +
      `Apri il link, scrivi la nuova password e rientri subito.`,
    cta: { label: "Scegli la nuova password", url: link },
    fallbackLink: link,
    notes: [
      "Il link vale per poco tempo e una volta sola: se è scaduto, chiedine un altro da «Password dimenticata?».",
      "La richiesta non è partita da te? Ignora questa email: la password resta quella di prima.",
    ],
    footerReason: "Ricevi questa email perché qualcuno ha chiesto di recuperare la password dell'account CombiBet con questo indirizzo.",
  });
  const text = `${hello(username)},\n\nabbiamo ricevuto la richiesta di cambiare la password del tuo account CombiBet. ` +
    `Per sceglierne una nuova apri questo link:\n${link}\n\n` +
    `Il link vale per poco tempo e una volta sola. Se la richiesta non è partita da te, ignora questa email: ` +
    `la password resta quella di prima.${TEXT_FOOTER}`;
  return { subject: "Scegli una nuova password per CombiBet", html, text };
}

/** Chi entra con Google o Facebook non ha una password da recuperare: gli si ricorda quale pulsante usare. */
export function socialLoginEmail(username: string, provider: "Google" | "Facebook"): EmailContent {
  const html = renderEmail({
    preheader: `Il tuo account CombiBet si apre con ${provider}.`,
    title: `${hello(username)}, il tuo accesso è con ${provider}`,
    intro: `Hai chiesto di recuperare la password, ma il tuo account <strong style="color:${C.ink}">CombiBet</strong> non ne ha una: ` +
      `si apre con il pulsante <strong style="color:${C.ink}">Continua con ${provider}</strong>.`,
    cta: { label: "Vai a CombiBet", url: SITE_URL },
    notes: ["La richiesta non è partita da te? Ignora questa email: non è cambiato nulla."],
    footerReason: "Ricevi questa email perché qualcuno ha chiesto di recuperare la password dell'account CombiBet con questo indirizzo.",
  });
  const text = `${hello(username)},\n\nhai chiesto di recuperare la password, ma il tuo account CombiBet non ne ha una: ` +
    `si apre con il pulsante "Continua con ${provider}".\n${SITE_URL}\n\n` +
    `Se la richiesta non è partita da te, ignora questa email: non è cambiato nulla.${TEXT_FOOTER}`;
  return { subject: `Il tuo account CombiBet si apre con ${provider}`, html, text };
}

/** Avviso dopo il cambio: se non e' stata la persona, deve poter rimediare subito. */
export function passwordChangedEmail(username: string): EmailContent {
  const html = renderEmail({
    preheader: "La password del tuo account CombiBet è stata cambiata.",
    title: `${hello(username)}, la password è cambiata`,
    intro: `La password del tuo account <strong style="color:${C.ink}">CombiBet</strong> è stata appena cambiata. ` +
      `Per sicurezza abbiamo chiuso gli accessi sugli altri dispositivi: lì entra di nuovo con quella nuova.`,
    notes: ["Non hai cambiato tu la password? Apri CombiBet, tocca Accedi e poi «Password dimenticata?» per sceglierne subito un'altra."],
    footerReason: "Ricevi questa email perché è cambiata la password dell'account CombiBet con questo indirizzo.",
  });
  const text = `${hello(username)},\n\nla password del tuo account CombiBet è stata appena cambiata. Per sicurezza abbiamo chiuso ` +
    `gli accessi sugli altri dispositivi: lì entra di nuovo con quella nuova.\n\n` +
    `Se non hai cambiato tu la password, apri ${SITE_URL}, tocca Accedi e poi "Password dimenticata?" per sceglierne subito un'altra.${TEXT_FOOTER}`;
  return { subject: "La password di CombiBet è stata cambiata", html, text };
}
