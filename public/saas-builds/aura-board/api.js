const sessions = new Map();
const leads = [];
const conversations = [
  { visitor: 'Visiteur #4821', outcome: 'RDV pris', sentiment: 'pos', ts: Date.now() - 1000 * 60 * 4 },
  { visitor: 'Visiteur #4820', outcome: 'Achat', sentiment: 'pos', ts: Date.now() - 1000 * 60 * 12 },
  { visitor: 'Visiteur #4819', outcome: 'En réflexion', sentiment: 'neu', ts: Date.now() - 1000 * 60 * 31 },
  { visitor: 'Visiteur #4818', outcome: 'Abandon', sentiment: 'neg', ts: Date.now() - 1000 * 60 * 52 },
  { visitor: 'Visiteur #4817', outcome: 'Abonnement', sentiment: 'pos', ts: Date.now() - 1000 * 60 * 70 }
];
const agents = new Map();

let stats = {
  conversations: 1284,
  conversions: 317,
  appointments: 96,
  trend: [40, 55, 48, 70, 62, 85, 92]
};

const rid = (n = 10) => Math.random().toString(36).slice(2, 2 + n);
const now = () => Date.now();

function intentOf(text = '') {
  const t = text.toLowerCase();
  if (/(rdv|rendez|créneau|appel|réserv|disponib)/.test(t)) return 'appointment';
  if (/(achat|acheter|commande|panier|prix|tarif|payer)/.test(t)) return 'purchase';
  if (/(abonn|souscri|plan|forfait)/.test(t)) return 'subscription';
  if (/(install|snippet|intégr|head|script)/.test(t)) return 'onboarding';
  if (/(conversion|vente|client|visiteur)/.test(t)) return 'growth';
  return 'discovery';
}

function sentimentOf(text = '') {
  const t = text.toLowerCase();
  if (/(super|génial|parfait|excellent|merci|oui|j'adore|top)/.test(t)) return 'pos';
  if (/(non|cher|compliqué|déçu|problème|bug|nul)/.test(t)) return 'neg';
  return 'neu';
}

function genResponse(text = '', cfg = {}) {
  const name = cfg.name || 'Aura';
  const intent = intentOf(text);
  const lib = {
    growth: `Excellent objectif. ${name} accueille chaque visiteur, le rassure et le guide en douceur vers l'achat ou la prise de RDV — 24h/24.`,
    appointment: `Avec plaisir. Je peux vous proposer un créneau dès cette semaine et confirmer le rendez-vous en quelques secondes.`,
    purchase: `Bonne nouvelle : je vous aide à choisir le bon produit et à finaliser votre commande sans friction.`,
    subscription: `Parfait. Je vous explique le forfait le plus adapté et je peux activer votre abonnement immédiatement.`,
    onboarding: `Un seul snippet à coller dans votre \`<head>\`. Aucun build, aucune dépendance — prêt en 30 secondes. Je vous génère ça ?`,
    discovery: `Je suis ${name}, votre vendeur IA. Dites-moi votre besoin et je vous guide vers la meilleure action.`
  };
  return { text: lib[intent] || lib.discovery, intent };
}

function buildSnippet(cfg, id) {
  const name = cfg.name || 'Aura';
  const voice = cfg.voice || 'Nova (féminine)';
  const goal = cfg.goal || 'Prise de RDV';
  const color = cfg.color || '#8B5CF6';
  return `<script src="https://cdn.auraboard.ai/v1.js" data-agent="${id}" data-name="${name}" data-voice="${voice}" data-goal="${goal}" data-color="${color}" async><\/script>`;
}

function send(res, code, data) {
  res.status(code).json(data);
}

export default function handler(req, res) {
  const url = (req.url || '').split('?')[0].replace(/^\/+/, '').replace(/^api\/+/, '');
  const method = (req.method || 'GET').toUpperCase();
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const route = `${method} ${url}`;

  try {
    switch (route) {
      case 'POST voice/session': {
        const id = rid(12);
        const token = 'aura_' + rid(20);
        const mode = body.mode === 'prod' ? 'prod' : 'demo';
        sessions.set(id, { id, token, mode, createdAt: now(), turns: [] });
        return send(res, 200, {
          sessionId: id,
          token,
          mode,
          expiresIn: 600,
          wsUrl: `wss://rt.auraboard.ai/v1/${id}`,
          message: 'Session vocale démarrée.'
        });
      }

      case 'POST voice/transcribe': {
        const hints = ['Je cherche à augmenter mes conversions.', 'Et l\'installation ?', 'Combien ça coûte ?', 'Je veux prendre un rendez-vous.'];
        const text = body.text || body.transcript || hints[Math.floor(Math.random() * hints.length)];
        return send(res, 200, {
          text,
          confidence: 0.96,
          lang: body.lang || 'fr',
          durationMs: body.durationMs || 1800
        });
      }

      case 'POST agent/respond': {
        const cfg = body.config || {};
        const r = genResponse(body.text || '', cfg);
        const sess = body.sessionId && sessions.get(body.sessionId);
        if (sess) sess.turns.push({ role: 'agent', text: r.text, ts: now() });
        return send(res, 200, {
          text: r.text,
          intent: r.intent,
          conversion: r.intent !== 'discovery',
          suggestions: ['Générer mon snippet', 'Voir les tarifs', 'Prendre un RDV'],
          sentiment: sentimentOf(body.text || '')
        });
      }

      case 'POST agent/speak': {
        const text = body.text || '';
        return send(res, 200, {
          ok: true,
          voice: body.voice || 'Nova',
          format: 'audio/mpeg',
          durationMs: Math.max(800, Math.round(text.length * 55)),
          audioUrl: `https://tts.auraboard.ai/v1/${rid(16)}.mp3`,
          marks: text.split(' ').slice(0, 12).map((w, i) => ({ w, t: i * 220 }))
        });
      }

      case 'POST snippet/generate': {
        const id = 'ag_' + rid(8);
        const cfg = {
          name: body.name || 'Aura',
          voice: body.voice || 'Nova (féminine)',
          goal: body.goal || 'Prise de RDV',
          color: body.color || '#8B5CF6'
        };
        const snippet = buildSnippet(cfg, id);
        agents.set(id, { id, ...cfg, createdAt: now() });
        return send(res, 200, {
          id,
          snippet,
          config: cfg,
          installUrl: `https://app.auraboard.ai/agents/${id}`,
          status: 'ready'
        });
      }

      case 'GET dashboard/stats': {
        const rate = stats.conversations ? +((stats.conversions / stats.conversations) * 100).toFixed(1) : 0;
        return send(res, 200, {
          conversations: stats.conversations,
          conversions: stats.conversions,
          conversionRate: rate,
          appointments: stats.appointments,
          trend: stats.trend,
          deltas: { conversations: '+12%', conversions: '+8%', conversionRate: '+3%', appointments: '+21%' }
        });
      }

      case 'GET conversations': {
        const items = conversations
          .slice()
          .sort((a, b) => b.ts - a.ts)
          .map(c => ({ visitor: c.visitor, outcome: c.outcome, sentiment: c.sentiment, ts: c.ts }));
        return send(res, 200, { items, total: items.length });
      }

      case 'POST leads/action': {
        const type = body.type || 'unknown';
        const entry = { id: rid(8), type, meta: body.meta || {}, ts: now() };
        leads.push(entry);

        if (type === 'demo_complete') {
          stats.conversations += 1;
        } else if (/(rdv|appointment|rendez)/i.test(type)) {
          stats.appointments += 1;
          stats.conversions += 1;
          conversations.unshift({ visitor: `Visiteur #${4822 + leads.length}`, outcome: 'RDV pris', sentiment: 'pos', ts: now() });
        } else if (/(achat|purchase|buy)/i.test(type)) {
          stats.conversions += 1;
          conversations.unshift({ visitor: `Visiteur #${4822 + leads.length}`, outcome: 'Achat', sentiment: 'pos', ts: now() });
        } else if (/(abo|subscription|abonn)/i.test(type)) {
          stats.conversions += 1;
          conversations.unshift({ visitor: `Visiteur #${4822 + leads.length}`, outcome: 'Abonnement', sentiment: 'pos', ts: now() });
        }
        if (conversations.length > 30) conversations.length = 30;

        return send(res, 200, { ok: true, lead: entry, recorded: true });
      }

      default:
        return send(res, 404, { error: 'Route introuvable', route });
    }
  } catch (e) {
    return send(res, 500, { error: 'Erreur serveur', detail: String(e && e.message || e) });
  }
}
