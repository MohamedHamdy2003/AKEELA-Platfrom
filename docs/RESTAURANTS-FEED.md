# Home Page Restaurants Feed (`GET /api/v1/restaurants`)

دليل الـ Endpoint الرئيسي لعرض **المطاعم النشطة** في الصفحة الرئيسية (`Home Page`) لتطبيق الموبايل مع Pagination كامل، وفلتر `open_only`، وخوارزمية ترتيب ذكية، وعدّاد تلقائي للعروض المتاحة حاليًا (`active_offers_count`).

---

## 1. معلومات الـ Endpoint الأساسية

| الخاصية                 | القيمة                                                                            |
| :---------------------- | :-------------------------------------------------------------------------------- |
| **Method & Path**       | `GET /api/v1/restaurants`                                                         |
| **Production URL**      | `https://api.akeelaonline.tech/api/v1/restaurants`                                |
| **Local URL**           | `http://localhost:3000/api/v1/restaurants`                                        |
| **Authentication**      | **Public** — لا يتطلب `Authorization` Header أو تسجيل دخول                        |
| **Customer Swagger**    | `https://api.akeelaonline.tech/api/v1/docs/customer/` (قسم `09. Public Menu`)     |
| **Currency & Timezone** | `EGP` · التوقيت `Africa/Cairo`                                                    |
| **HTTP Cache**          | `Cache-Control: public, max-age=15, stale-while-revalidate=30` (+ كاش ذاكرة 20 ث) |

---

## 2. المعاملات (`Query Parameters`)

| Parameter   | النوع     | مطلوب؟ | الافتراضي | القيم المسموحة                                                                 |
| :---------- | :-------- | :----: | :-------: | :----------------------------------------------------------------------------- |
| `page`      | `integer` |   لا   |    `1`    | من `1` إلى `10000` (يُتجاهل لحساب الإزاحة عند تمرير `offset`).                  |
| `per_page`  | `integer` |   لا   |   `20`    | من `1` إلى `100` (`limit` له الأولوية عليه عند تمريره).                        |
| `limit`     | `integer` |   لا   |     —     | بديل اختياري لـ `per_page` (من `1` إلى `100`).                                 |
| `offset`    | `integer` |   لا   |     —     | إزاحة اختيارية تبدأ من `0` حتى `1000000` (لها الأولوية على `page`).            |
| `open_only` | `boolean` |   لا   |  `false`  | `true` أو `false` — عند `true` تُرجع المطاعم المفتوحة حاليًا فقط بتوقيت القاهرة. |

> **ميزات مستقبلية مؤجّلة (`Future Features`):**
>
> - معامل `sort` مؤجّل كميزة مستقبلية؛ جميع الطلبات تُرتّب تلقائيًا بخوارزمية الترتيب الذكي أدناه.
> - الترتيب حسب المسافة الجغرافية (`latitude` / `longitude`) مؤجّل كميزة مستقبلية.
> - تمرير أي معامل غير مدعوم (`sort`, `latitude`, `longitude`) يُرجع `422 VALIDATION_ERROR`.

---

## 3. خوارزمية الترتيب الذكي للمطاعم

### أولًا: الأولوية الحتمية (`Hard Priority`)

1. **المطاعم المفتوحة الآن أولًا (`is_open DESC`)**: تُحسب بتوقيت `Africa/Cairo` مع دعم ساعات العمل الممتدة بعد منتصف الليل (`closes_at < opens_at`).
2. **المطاعم التي لديها منيو فعلي أولًا (`has_menu DESC`)**: أي مطعم يملك منتجًا نشطًا واحدًا على الأقل داخل تصنيف نشط، أو عرضًا نشطًا داخل نافذة البيع الحالية، يظهر دائمًا قبل المطاعم الفارغة.

### ثانيًا: درجة الترتيب المركّبة (`rank_score` من 100 نقطة)

1. **الطلب والزخم الحديث (`40` نقطة كحد أقصى):**
   - `LEAST(40, LN(1 + orders_30d + orders_7d) * 11)`
   - تحسب الطلبات الناجحة/النشطة آخر 30 يومًا مع وزن مضاعف لآخر 7 أيام (مع استبعاد `Cancelled` و`Rejected` و`Failed`)، وباستخدام اللوغاريتم الطبيعي لمنع احتكار مطعم واحد للصدارة.
2. **جودة الالتزام والموثوقية (`20` نقطة كحد أقصى):**
   - `20 * ((orders_30d + 4.25) / (decided_30d + 5.0))`
   - نسبة القبول/الإتمام خلال آخر 30 يومًا مع **Bayesian Smoothing** حتى لا يُظلم مطعم جديد بـ 0 طلبات؛ تُعاقَب حالات `Rejected` و`Failed` فقط ولا يُعاقَب المطعم على إلغاء العميل (`Cancelled`).
3. **ولاء العملاء وتكرار الطلب (`10` نقاط كحد أقصى):**
   - `LEAST(10, LN(1 + repeat_customers_30d) * 4.5)`
   - عدد العملاء المختلفين الذين طلبوا من المطعم مرتين أو أكثر خلال آخر 30 يومًا.
4. **العروض النشطة وجاهزية الكارت (`15` نقطة كحد أقصى):**
   - **+8 نقاط** عند وجود عرض نشط سارٍ واحد على الأقل (`active_offers_count > 0`).
   - **+4 نقاط** عند وجود صورة مطعم (`rest_image_url_mobile`).
   - **+3 نقاط** عند توفر منيو غني (5 منتجات نشطة على الأقل داخل تصنيفات نشطة).
5. **دفعة اكتشاف المطاعم الجديدة (`15` نقطة كحد أقصى — `Cold-Start Boost`):**
   - تتناقص خطيًا خلال أول **14 يومًا** (336 ساعة) من إنشاء المطعم: `15 * (1 - age_hours / 336)`، وتُمنح **فقط** إذا كان للمطعم منيو فعلي (`has_menu = true`).

_(عند تساوي النقاط: `created_at DESC, rest_id DESC` لضمان ثبات الترتيب عبر صفحات الـ Pagination.)_

---

## 4. الحقل التلقائي `active_offers_count`

- يُحسب **تلقائيًا من السيرفر** (ولا يمكن للمطعم إدخاله أو تعديله يدويًا).
- يساوي عدد العروض التابعة للمطعم التي تحقق الشروط الثلاثة معًا لحظة الطلب:
  - `is_active = true`
  - `starts_at <= NOW()`
  - `expires_at > NOW()`
- العروض الموقوفة أو المنتهية أو المستقبلية لا تُحتسب أبدًا.
- يظهر الحقل في كل من `GET /api/v1/restaurants` و`GET /api/v1/restaurants/:rest_id`.

---

## 5. أمثلة الطلبات والردود

### الحالة 1: الصفحة الأولى للـ Home Page

**Request:**

```http
GET /api/v1/restaurants?page=1&per_page=10
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "message": "Records returned.",
  "data": [
    {
      "rest_id": "2",
      "rest_title": "شاورما كرم الشام الاصلي",
      "rest_description": "شاورما سوري ووجبات عربي",
      "rest_image_url_mobile": "https://api.akeelaonline.tech/images/example-rest.webp",
      "rest_address": "شارع السلطان حسين، الإسماعيلية",
      "longitude": "32.2723000",
      "latitude": "30.5965000",
      "opens_at": "10:00:00",
      "closes_at": "02:00:00",
      "is_open": true,
      "active_offers_count": 2
    }
  ],
  "meta": {
    "page": 1,
    "per_page": 10,
    "total": 18,
    "last_page": 2
  }
}
```

### الحالة 2: المطاعم المفتوحة الآن فقط مع `limit` و`offset`

```http
GET /api/v1/restaurants?open_only=true&limit=10&offset=10
```

### الحالة 3: معامل غير مدعوم (`sort` أو `latitude`) (`422 VALIDATION_ERROR`)

```http
GET /api/v1/restaurants?sort=popular
```

```json
{
  "success": false,
  "message": "Please review the submitted fields.",
  "error": {
    "code": "VALIDATION_ERROR",
    "fields": {
      "sort": ["property sort should not exist"]
    }
  }
}
```
