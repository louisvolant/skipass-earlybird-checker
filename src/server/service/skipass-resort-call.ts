import axios from 'axios';
import * as htmlparser2 from 'htmlparser2';
import { getConfigurations } from './checker-configuration-service.ts';
import { saveCheckContent } from './checker-history-service.ts';
import type { CheckResult } from './mailer-service.ts';

const searchUrl = process.env.BASE_SKI_RESORT_URL_SHOP;

// Optional authenticated session cookies for the resort shop, provided via the
// SKI_RESORT_COOKIE environment variable. Never hardcode cookie values in
// source control: any committed session identifier must be considered
// compromised and revoked on the target site.

/**
 * Build the request headers sent to the resort website.
 * Session cookies are only attached when explicitly configured.
 */
export function buildResortHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36',
  };
  const referer = process.env.BASE_SKI_RESORT_URL;
  if (referer) {
    headers.Referer = referer;
  }
  const resortCookie = process.env.SKI_RESORT_COOKIE;
  if (resortCookie) {
    headers.Cookie = resortCookie;
  }
  return headers;
}

function buildFullCheckUrl(baseUrl: string, dateToCheck: string): string {
  try {
    const parsedUrl = new URL(baseUrl);
    parsedUrl.searchParams.set('partner_date', dateToCheck);
    parsedUrl.searchParams.set('start_date', dateToCheck);
    return parsedUrl.toString();
  } catch {
    return `${baseUrl}?partner_date=${dateToCheck}&start_date=${dateToCheck}`;
  }
}

async function performCheckForConfig(
  config: {
    id: number;
    target_date: string;
    target_label: string;
    target_url?: string | null;
    is_mail_alert: boolean | number;
    mail_alert_address?: string | null;
    mail_alert_contact?: string | null;
  },
  signal?: AbortSignal
) {
  if (signal?.aborted) {
    throw new Error('Check aborted: client disconnected');
  }
  const { target_date: dateToCheck, target_label: searchTerm } = config;
  const targetUrl = config.target_url?.trim() || process.env.BASE_SKI_RESORT_URL_SHOP || searchUrl;
  if (!targetUrl) {
    throw new Error('No target URL configured for checker config');
  }
  const custom_headers = buildResortHeaders();
  const fullUrl = buildFullCheckUrl(targetUrl, dateToCheck);

  try {
    // TLS certificate verification is always left enabled: the crawler must
    // never accept a spoofed certificate that would let a man-in-the-middle
    // inject arbitrary content into the stored check history.
    const response = await axios.get(targetUrl, {
      params: { partner_date: dateToCheck, start_date: dateToCheck },
      headers: custom_headers,
      signal,
    });

    console.log(`Response data length: ${response.data.length}`);

    const productRows: { linkText: string; buttonText: string }[] = [];
    let currentProductRow: { linkText: string; buttonText: string } | null = null;
    let currentLinkText = '';
    let currentButtonText = '';
    let insideProductRow = false;
    let insideLink = false;
    let insideButton = false;

    // Parse resort HTML DOM using htmlparser2 to extract product row names and action buttons
    const parser = new htmlparser2.Parser({
      onopentag(name, attribs) {
        if (attribs.class?.includes('product-row') && !insideProductRow) {
          insideProductRow = true;
          currentProductRow = { linkText: '', buttonText: '' };
          console.log('Found product-row');
        }
        if (insideProductRow && name === 'a' && attribs.class?.includes('product-row__link')) {
          insideLink = true;
          currentLinkText = '';
          console.log('Found product-row__link');
        }
        if (insideProductRow && attribs.class?.includes('button__text')) {
          insideButton = true;
          currentButtonText = '';
          console.log('Found button__text');
        }
      },
      ontext(text) {
        const trimmedText = text.trim();
        if (insideLink && trimmedText) currentLinkText += trimmedText;
        if (insideButton && trimmedText) currentButtonText += trimmedText;
      },
      onclosetag(name) {
        if (insideProductRow && name === 'a' && insideLink) {
          insideLink = false;
          if (currentProductRow) {
            currentProductRow.linkText = currentLinkText.trim();
            console.log('Closed link, linkText:', currentLinkText.trim());
          }
        }
        if (insideProductRow && name === 'span' && insideButton) {
          insideButton = false;
          if (currentProductRow) {
            currentProductRow.buttonText = currentButtonText.trim();
            console.log('Closed button, buttonText:', currentButtonText.trim());
            if (currentProductRow.linkText && currentProductRow.buttonText) {
              productRows.push(currentProductRow);
              console.log('Pushed to productRows:', currentProductRow);
              insideProductRow = false;
              currentProductRow = null;
            }
          }
        }
      },
    });

    parser.write(response.data);
    parser.end();
    console.log('Parsed product rows:', JSON.stringify(productRows, null, 2));

    const productRow = productRows.find(
      (row) => row.linkText.toLowerCase().trim() === searchTerm.toLowerCase().trim()
    );

    if (productRow) {
      console.log(`[${new Date().toISOString()}] "${searchTerm}" found for date ${dateToCheck}!`);
      console.log(`Raw buttonText: "${productRow.buttonText}"`);

      const priceMatch = productRow.buttonText.match(/€(\d+(?:[.,]\d{1,2})?)/);
      let price: string | null = null;
      if (priceMatch) {
        price = parseFloat(priceMatch[1].replace(',', '.')).toString();
        console.log(`Extracted Price: €${price}`);
      } else {
        console.warn(`Price not found in buttonText: "${productRow.buttonText}"`);
      }

      await saveCheckContent(response.status.toString(), fullUrl, dateToCheck, searchTerm, price, response.data);
      return { found: true, price };
    } else {
      console.log(
        `[${new Date().toISOString()}] "${searchTerm}" not found in product rows for date ${dateToCheck}.`
      );
      await saveCheckContent(response.status.toString(), fullUrl, dateToCheck, searchTerm, null, response.data);
      return { found: false, price: null };
    }
  } catch (error) {
    console.error(`Error during check for date ${dateToCheck} and label ${searchTerm}:`, error);
    const axiosError = error as { response?: { status?: number }; message: string };
    await saveCheckContent(
      axiosError.response?.status?.toString() || '0',
      fullUrl,
      dateToCheck,
      searchTerm,
      null,
      axiosError.message
    );
    return { found: false, price: null, error: axiosError.message };
  }
}

export async function checkSkiPassStation(signal?: AbortSignal): Promise<CheckResult[]> {
  try {
    if (signal?.aborted) {
      console.log('Skipping resort check: request was aborted by client');
      return [];
    }

    const configurations = await getConfigurations(true);
    if (configurations.length === 0 || signal?.aborted) {
      console.log('No active configurations found or request aborted.');
      return [];
    }

    const results = await Promise.all(
      configurations.map(async (config) => {
        if (signal?.aborted) {
          return null;
        }
        console.log(
          `Running check for target_date: ${config.target_date}, target_label: ${config.target_label}`
        );
        const result = await performCheckForConfig(config, signal);
        return {
          configId: config.id,
          target_date: config.target_date,
          target_label: config.target_label,
          is_mail_alert: config.is_mail_alert,
          mail_alert_address: config.mail_alert_address,
          mail_alert_contact: config.mail_alert_contact,
          ...result,
        };
      })
    );

    return results.filter(Boolean) as unknown as CheckResult[];
  } catch (error) {
    console.error('Error in checkSkiPassStation:', error);
    throw error;
  }
}
