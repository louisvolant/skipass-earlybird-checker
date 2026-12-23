// src/server/config/mailjet.ts
// Lightweight Web Standard fetch client for the Mailjet v3.1 Send API.
// Avoids node-mailjet's browser AMD bundle (mailjet.web.js) which crashes in Cloudflare Workers.

export const MAILJET_SEND_URL = 'https://api.mailjet.com/v3.1/send';

export interface MailjetMessage {
  From: { Email?: string; Name: string };
  To: Array<{ Email: string; Name: string }>;
  Subject: string;
  TextPart: string;
  HTMLPart: string;
}

export interface MailjetSendPayload {
  Messages: MailjetMessage[];
}

export function buildMailjetAuthHeader(apiKey: string, apiSecret: string): string {
  return `Basic ${btoa(`${apiKey}:${apiSecret}`)}`;
}

export async function sendMailjetMessages(payload: MailjetSendPayload): Promise<void> {
  const apiKey = process.env.MAILJET_API_KEY;
  const apiSecret = process.env.MAILJET_SECRET_KEY;

  if (!apiKey || !apiSecret) {
    throw new Error('Mailjet credentials (MAILJET_API_KEY / MAILJET_SECRET_KEY) are not configured');
  }

  const response = await fetch(MAILJET_SEND_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: buildMailjetAuthHeader(apiKey, apiSecret),
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Mailjet API responded with HTTP ${response.status}${errorText ? `: ${errorText}` : ''}`);
  }
}
