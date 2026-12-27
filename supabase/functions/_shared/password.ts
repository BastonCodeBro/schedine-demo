// Regole comuni sulle password: le usano la registrazione (auth-signup) e il recupero (auth-password).

/** Testo dell'errore se la password non va bene, "" se va bene. Il limite di 72 e' in byte: e' quello di bcrypt. */
export function passwordError(password: string): string {
  if (password.length < 8) return "La password deve avere almeno 8 caratteri";
  if (new TextEncoder().encode(password).length > 72) return "La password è troppo lunga: usa al massimo 72 caratteri";
  return "";
}

// Protezione password trapelate (equivalente gratuito della funzione Pro di Supabase):
// k-anonymity su HaveIBeenPwned, inviamo solo i primi 5 caratteri dello SHA-1.
export async function isLeakedPassword(password: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const prefix = hex.slice(0, 5), suffix = hex.slice(5);
    const r = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "CombiBet-signup" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return false;
    const text = await r.text();
    for (const line of text.split("\n")) {
      const [suf, count] = line.trim().split(":");
      if (suf === suffix && Number(count) > 0) return true;
    }
    return false;
  } catch (_e) {
    return false; // se il servizio non risponde non blocchiamo la persona
  }
}
