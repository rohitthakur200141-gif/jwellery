# 🛡️ Complete E-Commerce Admin Panel Blueprint (Full-Feature Specification)

> **Purpose:** Hand this blueprint to any AI coding agent or full-stack developer to build the complete **Admin Panel (`admin.html`)** and its supporting **Express + MongoDB APIs** with every feature included—zero missing functionality, zero guesswork.

---

## 1. AI Agent Execution Directive

1. **Build every view, modal, and backend endpoint** specified below—do not omit dynamic add/remove controls, auto-SKU generation, collection linking, thumbnail upload, or section CMS toggles.
2. **Use the exact API contract & Mongoose schemas** in Section 3 so the Admin Panel integrates cleanly with the storefront (`index.html`, `collections.html`, `product.html`).
3. **Preserve the Luxury Design System**:
   - **Primary Accent (Maroon):** `#740E12`
   - **Secondary Accent (Gold):** `#D4AF37`
   - **Cream Surface / Canvas:** `#FAF7F2` / `#FDFBF7`
   - **Card Background:** `#FFFFFF` with `1px solid #E1E3E5` border
   - **Sidebar:** Dark luxury sidebar (`#1C1413` / `#2A1214`) with active maroon highlight, responsive mobile drawer, and bottom links (`Live Storefront ↗`, `Sign Out`).
   - **Feedback:** Non-blocking toast notifications (`#adminToast`) for every create, update, delete, upload, and SKU generation action.

---

## 2. Architecture & File Map

```text
├── admin.html                     # Single-page Admin Portal (7 Views + 3 Modals)
└── server/
    ├── server.js                  # Express app, static serving, /uploads disk mount
    ├── models/
    │   ├── Product.js             # Saree catalog schema
    │   ├── Collection.js          # Curated collections schema
    │   ├── Order.js               # Orders + blouse customization + Shiprocket AWB
    │   ├── User.js                # Customers & admin roles
    │   └── SiteSection.js         # Key-value CMS JSON store for homepage sections
    └── routes/
        ├── admin.js               # /api/admin/* (stats, product CRUD + auto-SKU + collection link, orders, users)
        ├── collections.js         # /api/collections/* (CRUD + slug lookup + product list)
        ├── sections.js            # /api/sections/* (GET all/key, PUT key + defaults)
        ├── upload.js              # /api/upload (Multer local disk upload -> /uploads/sarees/...)
        └── shipping.js            # /api/shipping/* (Shiprocket dispatch & live tracking)
```

---

## 3. Core Database Schemas & API Endpoints

### A. `Product` (`server/models/Product.js`)
- Fields: `id` (String, unique, e.g. `prod-1` or `prod-1234`), `name` (String, required), `sku` (String), `category` (String), `categoryName` (String), `type` (String — category or collection slug), `price` (Number, required), `mrp` (String), `sale` (String), `badge` (String), `image` (String, required), `thumb` (String), `gallery` ([String]), `material` (String), `description` (String), `inStock` (Boolean, default `true`), `createdAt` (Date).

### B. `Collection` (`server/models/Collection.js`)
- Fields: `id` (String, unique), `name` (String, required), `slug` (String, unique, lowercase), `description` (String), `image` (String — custom thumbnail URL), `badge` (String), `products` ([String] — array of `Product.id`), `isActive` (Boolean), `featured` (Boolean), `sortOrder` (Number), `createdAt` / `updatedAt` (Date).

### C. `Order` (`server/models/Order.js`)
- Fields: `orderId`, `customer` (`name`, `phone`, `email`), `address` (`street`, `city`, `state`, `pincode`), `items` (`productId`, `name`, `sku`, `price`, `qty`, `blouseOption`, `blousePrice`, `image`), `totalAmount`, `paymentMethod` (`COD` / `RAZORPAY`), `paymentStatus` (`PENDING`, `PAID`, `FAILED`), `orderStatus` (`CONFIRMED`, `PREPARING_DRAPE`, `DISPATCHED`, `DELIVERED`), `shiprocket` (`orderId`, `shipmentId`, `awbCode`, `courierName`, `trackingUrl`), `createdAt`.

### D. `User` (`server/models/User.js`)
- Fields: `name`, `email`, `phone`, `role` (`user` | `admin`), `isVip` (Boolean), `savedAddress` (Object), `createdAt`.

### E. `SiteSection` (`server/models/SiteSection.js`)
- Fields: `sectionKey` (String, unique), `data` (Mixed JSON), `updatedAt` (Date).

### F. Required API Endpoints
- **Dashboard & Catalog (`/api/admin`):**
  - `GET /api/admin/stats` → `{ totalProducts, inStockProducts, totalOrders, totalRevenue, totalUsers, recentOrders }`
  - `GET /api/admin/products` → All products
  - `POST /api/admin/products` → Create product (auto-generates unique SKU if omitted; **auto-links `product.id` to matching `Collection` via `$addToSet` when `type` matches a collection slug**)
  - `PUT /api/admin/products/:id` → Update product (**auto-links `product.id` to matching `Collection` via `$addToSet` if `type` is set**)
  - `DELETE /api/admin/products/:id` → Delete product
- **Orders & Shipping (`/api/admin` & `/api/shipping`):**
  - `GET /api/admin/orders` → All orders sorted newest first
  - `PUT /api/admin/orders/:orderId/status` → Update `orderStatus`
  - `PUT /api/admin/orders/:orderId/payment` → Update `paymentStatus`
  - `POST /api/shipping/dispatch/:orderId` → Push order to Shiprocket, generate AWB, update status to `DISPATCHED`
- **Users (`/api/admin`):**
  - `GET /api/admin/users` → List all registered users/customers
  - `PUT /api/admin/users/:id/role` → Toggle/update user role (`user` ↔ `admin`)
  - `DELETE /api/admin/users/:id` → Remove user
- **Collections (`/api/collections`):**
  - `GET /api/collections?all=true` → All collections with `productCount` and `previewImages` (up to 4)
  - `GET /api/collections/:slug` → Collection metadata + ordered `Product` objects
  - `POST /api/collections` → Create collection (auto-slugify + unique suffix on collision, `image`, `products[]`)
  - `PUT /api/collections/:id` → Update collection (`name`, `slug`, `image`, `products[]`, `isActive`)
  - `DELETE /api/collections/:id` → Delete collection (products remain in catalog)
- **Homepage CMS (`/api/sections`):**
  - `GET /api/sections` → Merged `DEFAULT_SECTIONS` + MongoDB `SiteSection` overrides
  - `GET /api/sections/:key` → Single section data
  - `PUT /api/sections/:key` → Upsert section JSON data
- **Media Upload (`/api/upload`):**
  - `POST /api/upload` (`multipart/form-data`, field `image`) → Saves file to `server/uploads/sarees/` via Multer and returns `{ success: true, url: '/uploads/sarees/<filename>' }`

---

## 4. All 7 Admin Views & Feature Specifications

### View 1: Executive Dashboard (`view-dashboard`)
- **4 KPI Cards:**
  1. **Total Revenue** (`#kpiRevenue`, formatted `₹` from confirmed/paid orders)
  2. **Total Orders** (`#kpiOrders`)
  3. **Total Sarees** (`#kpiProducts` + in-stock subtitle `#kpiStockStatus`)
  4. **VIP Customers** (`#kpiUsers`)
- **Recent Customer Orders Table:** Shows Order Reference, Customer, Total Value, Status badge, Order Date, plus a **"View All Orders"** button that switches to View 3.

---

### View 2: Products & Handloom Sarees (`view-products`)
- **Toolbar Controls:**
  - Search input (`#prodSearchInput`) filtering live by Saree Name, SKU, or Category Name.
  - Category / Collection filter (`#prodCategoryFilter`) containing Standard Loom Categories, Flash Sale / Offers, **AND dynamically appended `<optgroup label="Created Collections">`**.
  - Sort dropdown (`#prodSortFilter`): Default Catalog Order (`prod-1` → `prod-N`), Price Low→High, Price High→Low, Name A→Z.
  - **10-items-per-page pagination** (`#adminProdPageInfo`, `#adminProdPaginationBtns`).
- **Products Table:** Thumbnail + Name + Badge, `<code>SKU</code>`, Category pill, Sale Price (with strikethrough MRP), Stock status badge (`In Stock` / `Out of Stock`), Edit & Delete buttons.
- **Add / Edit Saree Modal (`#productModal`):**
  1. **Saree Name \***, **Sale Price (₹) \***, **MRP (₹)**
  2. **Loom Category / Collection \* (`#modalProdType`):**
     - `<optgroup label="Standard Loom Categories">`: `mangalgiri-pattu-sarees`, `pure-handloom-kanchi`, `banaras-sarees`, `mysore-crape-sarees`, `cotton-sarees`, `party-wear-sarees`, `fancy-sarees`, `chinon-fabric-sarees`.
     - `<optgroup label="Your Created Collections">` (dynamically populated from `/api/collections?all=true` via `populateCategoryDropdowns()`).
     - Selecting any created collection automatically sets `product.type = collection.slug` **and** links the saved saree into that collection's `products` array on the backend.
  3. **Auto-Generated Unique SKU Code (`#modalProdSku`):**
     - **Pre-filled automatically** whenever `+ Add New Saree` is clicked.
     - **Category-aware 2-letter prefix** (e.g., `MG-XXXX` for Mangalagiri, `KP-XXXX` for Kanchipuram, `BN-XXXX` for Banarasi, or derived 2-letter prefix for custom collections like `DI-XXXX` for Diwali).
     - **Collision-checked** against all existing `allProducts` SKUs so every generated code is guaranteed unique.
     - Changing the **Loom Category / Collection** dropdown while adding a new saree automatically regenerates the SKU with the new prefix.
     - **`⚡ Auto-Generate` button** next to the label lets the admin regenerate a fresh unique SKU anytime with a toast confirmation.
  4. **Special Offer Badge**, **Stock Status** (`In Stock` / `Out of Stock`).
  5. **Image Source + Multer Upload (`Upload File`) + Live Image Preview**.
  6. **Product Description / Heritage Story** (textarea — rendered on the storefront Product Info Page).
  7. **Fabric & Weave Specifications** (textarea).

---

### View 3: Orders Management (`view-orders`)
- **Status Filter (`#orderStatusFilter`):** All, `CONFIRMED`, `PREPARING_DRAPE`, `DISPATCHED`, `DELIVERED` + total count badge.
- **Orders Table:** Order # & Date, Customer & Contact, Delivery Address, Drapes & Blouse Customization details (Unstitched / Custom Stitching / Bridal Maggam), Financials, Payment Status selector (`PENDING`, `PAID`, `FAILED`), Fulfillment Status selector, **Dispatch via Shiprocket** button, and **View Invoice / Packing Slip** button.
- **Order Invoice & Packing Slip Modal (`#adminOrderDetailsModal`):**
  - Displays full branded header, customer contact & shipping address, itemized sarees with SKU & blouse customization breakdown, Shiprocket AWB / tracking info, and **`🖨️ Print Packing Slip / Invoice`** (`window.print()`).

---

### View 4: User & Customer Management (`view-customers`)
- **Customers Table:** Customer Name, Contact Information (Email & Phone), VIP Status badge, Account Role selector (`user` / `admin`), Registration Date, and **Delete User** button.

---

### View 5: Collections (`view-collections`)
- **Collections Grid (`#collectionsGrid`):**
  - Displays each collection card with cover thumbnail, `X Sarees` pill badge, collection name, clickable storefront URL (`collections.html?collection=<slug>`), up to 4 saree preview thumbnails, **Edit** button, and **Delete** button.
- **Add / Edit Collection Modal (`#collectionModal`):**
  1. **Collection Name \*** (auto-generates URL slug).
  2. **Collection Thumbnail (Optional):**
     - Live thumbnail preview (`#colThumbPreview`).
     - Image URL / Path input (`#colModalImage`) with live preview update.
     - **`Upload Photo` button** wired to the Multer uploader (`triggerSecUpload('colModalImage', 'colThumbPreview')`).
     - Smart fallback: if left blank, automatically uses the first selected saree's image (or default placeholder).
  3. **Select Products to Add:**
     - Live counter badge (`X Sarees Selected`), **`Select All`**, **`Clear`** buttons.
     - Search box (`#colPickerSearch`) filtering sarees by name, SKU, or fabric.
     - Scrollable checkbox list of all sarees with thumbnail, name, SKU, category, and price.
- **Sync:** Saving or deleting a collection calls `loadCollections()` which also refreshes `populateCategoryDropdowns()` so View 2's dropdown stays in sync.

---

### View 6: Front Page Section Editing CMS (`view-sections`)
- **Header:** **"View Live Storefront ↗"** link (`index.html`).
- **8 Section Navigation Pills:**
  1. `🌟 Hero Banners` (`hero`): Enable/Disable toggle + dynamic **Add Slide** & **🗑️ Remove** per slide (image preview, URL + Upload, Alt text, Link destination).
  2. `🧵 Weave of the Month` (`weave_of_the_month`): Enable/Disable toggle, Eyebrow, Subline, dynamic **Add Photo** & **🗑️ Remove** spotlight photos, Headline, Story Description, CTA Label & Link.
  3. `🪔 Curated Collections` (`curated_collections`): Enable/Disable toggle + dynamic **`+ Add Collection Card`** & **`🗑️ Remove`** per card (Photo preview + URL + Upload, Eyebrow Tag / Drape Count, Collection Title, Link Destination e.g. `collections.html?collection=...`, Action/Button text).
  4. `🧶 Fabric Curations` (`fabric_curations`): Enable/Disable toggle, Eyebrow, Subtitle, dynamic **`+ Add Fabric Card`** & **`🗑️ Remove`** per card (Image + Upload, Fabric Name, Icon Symbol, Filter Slug).
  5. `👑 Bridal Heirlooms` (`bridal_banner`): Enable/Disable toggle, Banner Background Photo + Upload, Title, Subtitle.
  6. `🪡 Designer Blouse` (`blouse_banner`): Enable/Disable toggle, Banner Photo + Upload, Title, Description, CTA Label & Link.
  7. `☀️ The Summer Edit` (`summer_edit`): Enable/Disable toggle, Eyebrow, Subtitle, dynamic **`+ Add Seasonal Card`** & **`🗑️ Remove`** per card (Image + Upload, Title/Badge, Story, Description, Button Label & Link).
  8. `💎 VIP Privileged Access` (`privileged_access`): Enable/Disable toggle, Tag, Headline, Description, Privacy Note.
- **Shared Section Rules:**
  - Every section has a **`Live on Homepage` / `Hidden from Homepage`** toggle switch (`enabled: true/false`). When `false`, `index.html` hides that section.
  - Every image field supports both manual URL entry and **Multer File Upload** via a shared hidden `#secGlobalImageUploader`.
  - Every section saves independently to `PUT /api/sections/:key` with toast confirmation.

---

### View 7: Media Uploads (`view-uploads`)
- File picker (`#mediaFileInput`) uploading directly to `POST /api/upload` (Multer local disk `/uploads/sarees/`).
- Displays uploaded image preview, generated server URL (`#uploadedUrlBox`), and one-click **Copy URL** button (`#copyUrlBtn`).

---

## 5. Implementation Verification Checklist (For Receiving Agent)
- [ ] All 7 sidebar views switch cleanly and fetch live MongoDB data.
- [ ] Opening `+ Add New Saree` pre-fills a unique, category-prefixed SKU and lists all created collections in `Loom Category / Collection *`.
- [ ] Saving a saree under a created collection automatically links it into `Collection.products` in MongoDB.
- [ ] Adding or editing a collection allows setting/uploading a custom **Collection Thumbnail** and selecting sarees via the searchable checklist.
- [ ] All 8 homepage CMS panels load, toggle visibility, support **Add** and **Remove** on dynamic card/photo lists, upload images, and persist to `/api/sections/:key`.
- [ ] Orders support status updates, payment status updates, Shiprocket dispatch, and printable packing slips.
