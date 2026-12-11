import type { Driver, Order } from '@akeela/portal/models';
import { latinDigits } from '@akeela/portal/arabic-date-utils';

function formatMoney(value: string | null | undefined): string {
  if (!value) return '0.00 EGP';
  const [whole = '0', fraction = '00'] = String(value).split('.');
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    '.' +
    fraction.padEnd(2, '0').slice(0, 2) +
    ' EGP'
  );
}

function googleMapsUrl(latitude: string, longitude: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

/**
 * Normalizes Egyptian and international phone numbers into wa.me digits-only format
 * (country code + national number, no leading `+` or `00`).
 */
export function normalizeWhatsAppPhone(phone: string): string | null {
  const cleaned = latinDigits(phone).replace(/[^\d+]/g, '');
  if (!cleaned) return null;

  let digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Local Egyptian mobile format: 010/011/012/015xxxxxxxx -> 201xxxxxxxxx
  if (/^01[0125]\d{8}$/.test(digits)) {
    digits = '2' + digits;
  }

  if (!/^\d{8,15}$/.test(digits)) {
    return null;
  }

  return digits;
}

export function buildDriverOrderWhatsAppMessage(
  order: Order,
  driver?: Pick<Driver, 'driver_name'>,
): string {
  const lines: string[] = [`*طلب توصيل جديد — رقم ${order.order_id}*`];

  if (driver?.driver_name?.trim()) {
    lines.push(`السائق: ${driver.driver_name.trim()}`);
  }

  if (order.pickup) {
    lines.push(
      '',
      `*المطعم (الاستلام):* ${order.pickup.rest_title}`,
      `العنوان: ${order.pickup.rest_address}`,
      `الموقع: ${googleMapsUrl(order.pickup.latitude, order.pickup.longitude)}`,
    );
  }

  lines.push(
    '',
    '*التوصيل (العميل):*',
    `العنوان: ${order.customer_address}`,
    `الموقع: ${googleMapsUrl(order.delivery_latitude, order.delivery_longitude)}`,
  );

  if (order.notes?.trim()) {
    lines.push('', '*ملاحظات العميل:*', order.notes.trim());
  }

  if (order.items.length > 0) {
    lines.push('', '*الأصناف:*');
    for (const item of order.items) {
      lines.push(`• ${item.item_name} × ${item.quantity}`);
      if (item.notes?.trim()) {
        lines.push(`  ملاحظة: ${item.notes.trim()}`);
      }
      for (const addon of item.addons) {
        lines.push(`  + ${addon.addon_name} × ${addon.quantity}`);
      }
    }
  }

  lines.push(
    '',
    `*المبلغ المطلوب تحصيله:* ${formatMoney(order.total_price)} (شامل التوصيل ${formatMoney(order.delivery_fee)})`,
  );

  return lines.join('\n');
}

const MAX_WHATSAPP_ENCODED_TEXT = 4000;

export function buildDriverOrderWhatsAppUrl(
  order: Order,
  driver?: Pick<Driver, 'driver_name' | 'driver_phone'>,
): string | null {
  if (!driver?.driver_phone) return null;
  const phone = normalizeWhatsAppPhone(driver.driver_phone);
  if (!phone) return null;
  let text = buildDriverOrderWhatsAppMessage(order, driver);
  let encoded = encodeURIComponent(text);
  if (encoded.length > MAX_WHATSAPP_ENCODED_TEXT) {
    const compactOrder: Order = {
      ...order,
      items: order.items.slice(0, 10),
    };
    text = buildDriverOrderWhatsAppMessage(compactOrder, driver);
    if (order.items.length > 10) {
      text += `\n… (+${order.items.length - 10} أصناف أخرى في لوحة التوصيل)`;
    }
    encoded = encodeURIComponent(text);
    if (encoded.length > MAX_WHATSAPP_ENCODED_TEXT) {
      // Truncate cleanly on UTF-16 code point boundary before re-encoding.
      const chars = Array.from(text);
      while (chars.length > 0 && encoded.length > MAX_WHATSAPP_ENCODED_TEXT) {
        chars.splice(Math.floor(chars.length * 0.85));
        encoded = encodeURIComponent(chars.join('') + '\n…');
      }
    }
  }
  return `https://wa.me/${phone}?text=${encoded}`;
}
