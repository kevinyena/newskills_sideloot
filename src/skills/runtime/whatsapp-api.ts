import { loadDatabase } from './CeoAgent.js';

export interface ZernioConversation {
  _id: string;
  platform: string;
  accountId: string;
  updatedAt?: string;
  contact?: {
    name?: string;
    identifier?: string;
  };
}

export interface ZernioAccount {
  _id: string;
  platform: string;
  username: string;
}

export async function getWhatsAppAccount(): Promise<ZernioAccount> {
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!apiKey) throw new Error('ZERNIO_API_KEY manquante dans .env.');

  const res = await fetch('https://zernio.com/api/v1/accounts', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Zernio accounts: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { accounts: ZernioAccount[] };
  const waAcc = data.accounts.find((a) => a.platform === 'whatsapp');
  if (!waAcc) {
    throw new Error('Aucun compte WhatsApp lié sur Zernio pour cette clé API.');
  }
  return waAcc;
}

export async function sendWhatsAppMessage(conversationId: string, message: string): Promise<void> {
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!apiKey) throw new Error('ZERNIO_API_KEY manquante dans .env.');

  const waAcc = await getWhatsAppAccount();

  const url = `https://zernio.com/api/v1/inbox/conversations/${conversationId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountId: waAcc._id,
      message,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to send WhatsApp message via Zernio (HTTP ${res.status}): ${text}`);
  }
}

export async function findLastActiveConversation(): Promise<string | null> {
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch('https://zernio.com/api/v1/inbox/conversations', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as { conversations: ZernioConversation[] };
    const waConvs = data.conversations.filter((c) => c.platform === 'whatsapp');
    if (waConvs.length > 0) {
      // Return the most recently updated one
      return waConvs[0]!._id;
    }
  } catch (e) {
    console.error('[whatsapp-api] failed to find last active conversation:', e);
  }
  return null;
}

export function formatKpiMessage(businesses: any[]): string {
  let msg = `📊 *RAPPORT KPI SIDELOOT — TOUS LES BUSINESS*\n\n`;

  for (const b of businesses) {
    const k = b.kpis;
    const desc = b.description.slice(0, 50); // safety cap

    msg += `🔹 *${b.name.toUpperCase()}*\n`;
    msg += `_${desc}_\n`;
    msg += `• *KPIs globaux*: ${k.usersObtained} users | +$${k.cashMade} | ${k.churn} churn\n`;
    msg += `• *E-mails*: ${k.emailSent} envoyés | ${k.emailReplies} réponses | ${k.emailInterest} intéressés\n`;
    msg += `• *X DM*: ${k.xDmSent} envoyés | ${k.xDmReplies} réponses | ${k.xDmInterest} intéressés\n`;
    msg += `• *TikTok*: ${k.tiktokPosts} vidéos | ${k.tiktokViews} vues\n`;
    msg += `• *Instagram*: ${k.instaPosts} vidéos | ${k.instaViews} vues\n`;
    msg += `• *Support*: ${k.supportRequests} reçus | ${k.supportResolved} résolus | ${k.supportEscalated} escaladés\n`;
    
    const devFeats = k.devFeatures && k.devFeatures.length > 0 ? k.devFeatures.join(', ') : 'Aucune';
    const devBugs = k.devBugsFixed && k.devBugsFixed.length > 0 ? k.devBugsFixed.join(', ') : 'Aucun';
    msg += `• *Dev*: Features: [${devFeats}] | Bugs résolus: [${devBugs}]\n\n`;
  }

  msg += `CEO AI Sentinel platform active 🛡️`;
  return msg;
}

export async function broadcastKpis(): Promise<{ conversationId: string; message: string }> {
  const db = await loadDatabase();
  const conversationId = await findLastActiveConversation();

  if (!conversationId) {
    throw new Error(
      "Aucune conversation WhatsApp active n'a été trouvée sur Zernio. Veuillez d'abord envoyer un message WhatsApp au numéro +12074196093 pour initier la conversation."
    );
  }

  const message = formatKpiMessage(db.businesses);
  await sendWhatsAppMessage(conversationId, message);

  return { conversationId, message };
}
