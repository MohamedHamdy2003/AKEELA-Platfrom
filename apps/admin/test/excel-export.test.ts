import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRestaurantEarningsWorkbook } from '../src/lib/excel-export.ts';

test('buildRestaurantEarningsWorkbook generates a valid RTL OOXML .xlsx archive', () => {
  const bytes = buildRestaurantEarningsWorkbook({
    restId: '7',
    restTitle: 'مطعم بيت الشواية',
    ownerName: 'أحمد علي',
    periodLabel: 'من 2026-11-01 إلى 2026-11-02',
    analytics: {
      range: 'custom',
      date_from: '2026-11-01',
      date_to: '2026-11-02',
      generated_at: '2026-11-02T18:00:00.000Z',
      kpis: {
        food_revenue: '3000.00',
        delivery_fees_total: '360.00',
        gross_gmv: '3360.00',
        addons_revenue: '240.00',
        avg_order_value: '250.00',
        total_orders: 14,
        delivered_orders: 12,
        rejected_orders: 1,
        cancelled_orders: 1,
        acceptance_rate: 92.3,
        completion_rate: 85.7,
        rejection_rate: 7.1,
        cancellation_rate: 7.1,
        unique_customers: 9,
        repeat_customers: 3,
        repeat_customer_rate: 33.3,
        avg_fulfillment_minutes: 31.5,
      },
      previous_kpis: null,
      live_alerts: {
        pending_orders: 0,
        stale_pending_orders: 0,
        active_in_progress: 0,
        inactive_products: 0,
        expiring_offers: 0,
      },
      status_breakdown: {
        Pending: 0,
        Accepted: 0,
        Picked_Up: 0,
        Delivered: 12,
        Rejected: 1,
        Cancelled: 1,
        Failed: 0,
      },
      daily_series: [
        {
          date: '2026-11-01',
          orders: 6,
          delivered: 5,
          food_revenue: '1250.00',
          delivery_fees: '150.00',
          gross_gmv: '1400.00',
        },
        {
          date: '2026-11-02',
          orders: 8,
          delivered: 7,
          food_revenue: '1750.00',
          delivery_fees: '210.00',
          gross_gmv: '1960.00',
        },
      ],
      peak_hours: [],
      menu_totals: {
        active_categories: 3,
        active_products: 12,
        inactive_products: 1,
        active_addons: 4,
        active_offers: 1,
      },
      top_items: [
        {
          item_name: 'وجبة دجاج مشوي',
          item_type: 'product',
          units_sold: 10,
          revenue: '1500.00',
          share_pct: 50,
        },
      ],
      slow_items: [],
      top_addons: [],
      category_breakdown: [],
    },
  });

  // PKZIP local header signature "PK\x03\x04"
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const decoded = new TextDecoder().decode(bytes);
  assert.ok(decoded.includes('[Content_Types].xml'));
  assert.ok(decoded.includes('xl/workbook.xml'));
  assert.ok(decoded.includes('xl/worksheets/sheet1.xml'));
  assert.ok(decoded.includes('xl/worksheets/sheet2.xml'));
  assert.ok(decoded.includes('rightToLeft="1"'));
  assert.ok(decoded.includes('مطعم بيت الشواية'));
  assert.ok(decoded.includes('التفصيل اليومي'));
  assert.ok(decoded.includes('<v>3360</v>'));
});

test('buildRestaurantEarningsWorkbook neutralizes formulas, strips illegal XML chars, and labels 90-day all-time series', () => {
  const bytes = buildRestaurantEarningsWorkbook({
    restId: '9',
    restTitle: '=CMD("calc")\u0007',
    ownerName: '+201000000001',
    periodLabel: 'الكل',
    analytics: {
      range: 'all',
      generated_at: 'not-a-date',
      kpis: {
        food_revenue: '0.30',
        delivery_fees_total: '0.00',
        gross_gmv: '0.30',
        addons_revenue: '0.00',
        avg_order_value: '0.15',
        total_orders: 2,
        delivered_orders: 2,
        rejected_orders: 0,
        cancelled_orders: 0,
        acceptance_rate: 100,
        completion_rate: 100,
        rejection_rate: 0,
        cancellation_rate: 0,
        unique_customers: 1,
        repeat_customers: 1,
        repeat_customer_rate: 100,
        avg_fulfillment_minutes: 20,
      },
      previous_kpis: null,
      live_alerts: {
        pending_orders: 0,
        stale_pending_orders: 0,
        active_in_progress: 0,
        inactive_products: 0,
        expiring_offers: 0,
      },
      status_breakdown: {
        Pending: 0,
        Accepted: 0,
        Picked_Up: 0,
        Delivered: 2,
        Rejected: 0,
        Cancelled: 0,
        Failed: 0,
      },
      daily_series: [
        {
          date: '2026-11-01',
          orders: 1,
          delivered: 1,
          food_revenue: '0.10',
          delivery_fees: '0.00',
          gross_gmv: '0.10',
        },
        {
          date: '2026-11-02',
          orders: 1,
          delivered: 1,
          food_revenue: '0.20',
          delivery_fees: '0.00',
          gross_gmv: '0.20',
        },
      ],
      peak_hours: [],
      menu_totals: {
        active_categories: 1,
        active_products: 1,
        inactive_products: 0,
        active_addons: 0,
        active_offers: 0,
      },
      top_items: [
        {
          item_name: '@SUM(1,2)\u0000',
          item_type: 'product',
          units_sold: 2,
          revenue: '0.30',
          share_pct: 100,
        },
      ],
      slow_items: [],
      top_addons: [],
      category_breakdown: [],
    },
  });

  const extractXmlEntries = (zip: Uint8Array): string => {
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const decoder = new TextDecoder();
    const parts: string[] = [];
    let offset = 0;
    while (offset + 30 <= zip.byteLength) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) break;
      const size = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const dataStart = offset + 30 + nameLen + extraLen;
      parts.push(decoder.decode(zip.subarray(dataStart, dataStart + size)));
      offset = dataStart + size;
    }
    return parts.join('\n');
  };

  const xml = extractXmlEntries(bytes);
  assert.ok(xml.length > 0);
  assert.ok(!xml.includes('\u0007'));
  assert.ok(!xml.includes('\u0000'));
  assert.ok(xml.includes('&apos;=CMD(&quot;calc&quot;)'));
  assert.ok(xml.includes('&apos;+201000000001'));
  assert.ok(xml.includes('&apos;@SUM(1,2)'));
  assert.ok(xml.includes('التفصيل اليومي (آخر 90 يوماً)'));
  assert.ok(xml.includes('<v>0.3</v>'));
});
