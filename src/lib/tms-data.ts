export type Status = "approved" | "review" | "untranslated" | "ai";
export const LANGS = ["es", "de", "ja", "fr"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAMES: Record<Lang, string> = { es: "Spanish", de: "German", ja: "Japanese", fr: "French" };

export interface StringKey {
  key: string;
  source: string;
  langs: Record<Lang, { status: Status; pct: number; value: string }>;
  tags: string[];
  modified: string;
  author: string;
  screenshot: boolean;
  maxLen: number;
  plural?: boolean;
}

const L = (s: Status, pct: number, value = "") => ({ status: s, pct, value });

export const STRINGS: StringKey[] = [
  { key: "auth.login.button_submit", source: "Sign in", tags: ["Mobile App", "Landing Page"], modified: "2m ago", author: "Maria S.", screenshot: true, maxLen: 20,
    langs: { es: L("approved", 100, "Iniciar sesión"), de: L("approved", 100, "Anmelden"), ja: L("ai", 100, "サインイン"), fr: L("review", 100, "Se connecter") } },
  { key: "auth.welcome.greeting", source: "Welcome back, {userName}!", tags: ["Mobile App"], modified: "14m ago", author: "Kenji T.", screenshot: true, maxLen: 40,
    langs: { es: L("approved", 100, "¡Bienvenido de nuevo, {userName}!"), de: L("review", 100, "Willkommen zurück, {userName}!"), ja: L("ai", 100, "おかえりなさい、{userName}さん！"), fr: L("untranslated", 0) } },
  { key: "checkout.cart.item_count", source: "You have {count} items in your cart", tags: ["Checkout"], modified: "1h ago", author: "Lukas B.", screenshot: true, maxLen: 30, plural: true,
    langs: { es: L("review", 66, "Tienes {count} artículos"), de: L("untranslated", 33, "Sie haben {count} Artikel"), ja: L("ai", 100, "カートに{count}個の商品があります"), fr: L("untranslated", 0) } },
  { key: "checkout.payment.error_declined", source: "Your card was declined. Please try another payment method.", tags: ["Checkout"], modified: "3h ago", author: "Maria S.", screenshot: false, maxLen: 80,
    langs: { es: L("approved", 100, "Tu tarjeta fue rechazada. Prueba otro método de pago."), de: L("approved", 100, "Ihre Karte wurde abgelehnt."), ja: L("review", 100, "カードが拒否されました。"), fr: L("approved", 100, "Votre carte a été refusée.") } },
  { key: "checkout.summary.total", source: "Total: {amount} {currency}", tags: ["Checkout"], modified: "5h ago", author: "Aiko N.", screenshot: true, maxLen: 30,
    langs: { es: L("approved", 100, "Total: {amount} {currency}"), de: L("approved", 100, "Gesamt: {amount} {currency}"), ja: L("approved", 100, "合計: {amount} {currency}"), fr: L("approved", 100, "Total : {amount} {currency}") } },
  { key: "landing.hero.headline", source: "Ship global products in days, not months", tags: ["Landing Page"], modified: "Yesterday", author: "Priya R.", screenshot: true, maxLen: 50,
    langs: { es: L("ai", 100, "Lanza productos globales en días, no meses"), de: L("untranslated", 0), ja: L("untranslated", 0), fr: L("review", 100, "Lancez des produits mondiaux en quelques jours") } },
  { key: "landing.cta.start_trial", source: "Start free trial", tags: ["Landing Page"], modified: "Yesterday", author: "Priya R.", screenshot: false, maxLen: 24,
    langs: { es: L("approved", 100, "Prueba gratis"), de: L("ai", 100, "Kostenlos testen"), ja: L("ai", 100, "無料で試す"), fr: L("approved", 100, "Essai gratuit") } },
  { key: "settings.profile.save_changes", source: "Save changes", tags: ["Mobile App"], modified: "2d ago", author: "Lukas B.", screenshot: false, maxLen: 20,
    langs: { es: L("approved", 100, "Guardar cambios"), de: L("approved", 100, "Änderungen speichern"), ja: L("approved", 100, "変更を保存"), fr: L("approved", 100, "Enregistrer") } },
  { key: "notifications.push.order_shipped", source: "Your order #{orderId} has shipped", tags: ["Mobile App", "Checkout"], modified: "2d ago", author: "Kenji T.", screenshot: true, maxLen: 45,
    langs: { es: L("review", 100, "Tu pedido #{orderId} ha sido enviado"), de: L("untranslated", 0), ja: L("ai", 100, "ご注文 #{orderId} が発送されました"), fr: L("untranslated", 0) } },
  { key: "errors.network.offline", source: "You appear to be offline", tags: ["Mobile App"], modified: "4d ago", author: "Aiko N.", screenshot: false, maxLen: 35,
    langs: { es: L("approved", 100, "Parece que no tienes conexión"), de: L("approved", 100, "Sie sind offline"), ja: L("review", 100, "オフラインのようです"), fr: L("ai", 100, "Vous semblez être hors ligne") } },
];

export const TENANTS = [
  { name: "Acme Corp", region: "EU-West", plan: "Enterprise" },
  { name: "Globex Industries", region: "US-East", plan: "Enterprise" },
  { name: "Initech GmbH", region: "EU-Central", plan: "Growth" },
  { name: "Umbrella Health", region: "AP-South", plan: "Enterprise" },
];
