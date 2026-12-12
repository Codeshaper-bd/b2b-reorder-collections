export const MAX_CSV_BYTES = 64 * 1024;
export const MAX_ROWS = 100;
export const MAX_QUANTITY = 100000;
const MAX_SKU_LENGTH = 128;
const MAX_CATALOG_REQUESTS = 100;
const MAX_CATALOG_PRODUCTS = 500;
const MAX_CATALOG_VARIANTS = 10000;

const variantFields = "id sku title availableForSale requiresComponents";
const pageFields = "pageInfo { hasNextPage endCursor }";
export const catalogQuery = `query QuickOrderCatalog($after: String) {
  products(first: 20, after: $after, sortKey: ID) {
    nodes { id title isGiftCard requiresSellingPlan variants(first: 25) { nodes { ${variantFields} } ${pageFields} } }
    ${pageFields}
  }
}`;
export const variantsQuery = `query QuickOrderVariants($id: ID!, $after: String!) {
  product(id: $id) { id variants(first: 25, after: $after) { nodes { ${variantFields} } ${pageFields} } }
}`;

function checkSize(text) {
  if (typeof text !== "string" || text.length > MAX_CSV_BYTES ||
      new TextEncoder().encode(text).byteLength > MAX_CSV_BYTES) throw new Error("CSV must be at most 64 KB.");
}

// Quoted CSV fields, escaped quotes, CRLF and UTF-8 BOM are supported.
// Structural errors invalidate the entire import; row value errors are retained.
export function parseCsv(text) {
  checkSize(text);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records = [];
  let fields = [];
  let field = "";
  let state = "start";
  let line = 1;
  let rowLine = 1;
  const finishField = () => {
    fields.push(field);
    field = "";
    state = "start";
  };
  const finishRow = () => {
    finishField();
    records.push({ row: rowLine, fields });
    if (records.length > MAX_ROWS + 1) throw new Error("CSV must contain at most 100 data rows.");
    fields = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (state === "quoted") {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else state = "closed";
      } else {
        field += ch;
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
      }
      continue;
    }
    if (ch === "," || ch === "\r" || ch === "\n") {
      if (ch === ",") finishField();
      else {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        finishRow();
        line++;
        rowLine = line;
      }
      continue;
    }
    if (state === "closed" || (ch === '"' && state !== "start")) throw new Error("Malformed CSV quoting.");
    if (ch === '"') state = "quoted";
    else { state = "plain"; field += ch; }
  }
  if (state === "quoted") throw new Error("Unclosed CSV quote.");
  if (fields.length || state !== "start" || field) finishRow();
  const header = records.shift()?.fields.map(value => value.trim().toLowerCase());
  if (!header || header.length !== 2 || header[0] !== "sku" || header[1] !== "quantity") {
    throw new Error("CSV header must be sku,quantity.");
  }
  if (!records.length) throw new Error("CSV contains no order rows.");
  return records.map(({ row, fields }) => ({
    row, sku: fields[0] ?? "", quantity: fields[1] ?? "",
    shapeError: fields.length !== 2 ? "Expected exactly two columns." : "",
  }));
}

export async function readCsvFile(files) {
  if (!files || files.length !== 1) throw new Error("Select one CSV file, or paste its contents below.");
  const file = files[0];
  if (typeof file?.name !== "string" || !/\.csv$/i.test(file.name) ||
      !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_CSV_BYTES ||
      typeof file.arrayBuffer !== "function") throw new Error("Select a CSV file up to 64 KB.");
  let bytes;
  try { bytes = await file.arrayBuffer(); }
  catch { throw new Error("CSV file could not be read."); }
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== file.size) throw new Error("CSV file could not be read.");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("CSV file must contain valid UTF-8 text."); }
  return parseCsv(text);
}

export function validateRows(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ROWS) throw new Error("Enter 1 to 100 order rows.");
  return rows.map(row => {
    const sku = typeof row.sku === "string" ? row.sku.trim() : "";
    const quantityText = typeof row.quantity === "string" ? row.quantity.trim() : "";
    let error = row.shapeError || "";
    if (!error && (!sku || sku.length > MAX_SKU_LENGTH)) error = "SKU must contain 1 to 128 characters.";
    // Reject spreadsheet formulas, controls and invisible directional formatting.
    if (!error && (/^[=+\-@]/u.test(sku) || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(row.sku))) {
      error = "Unsafe SKU characters.";
    }
    const quantity = /^[0-9]+$/.test(quantityText) ? Number(quantityText) : NaN;
    if (!error && (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY)) {
      error = "Quantity must be a whole number from 1 to 100,000.";
    }
    return { row: row.row, sku, quantity: Number.isSafeInteger(quantity) ? quantity : null, error };
  });
}

function page(value, after, seen) {
  if (!Array.isArray(value?.nodes) || typeof value.pageInfo?.hasNextPage !== "boolean" ||
      value.nodes.some(node => !node || typeof node !== "object")) throw new Error("Incomplete catalog response.");
  const cursor = value.pageInfo.hasNextPage ? value.pageInfo.endCursor : null;
  if (value.pageInfo.hasNextPage && (!cursor || typeof cursor !== "string" || cursor === after || seen.has(cursor) || !value.nodes.length)) {
    throw new Error("Invalid catalog pagination.");
  }
  if (cursor) seen.add(cursor);
  return { nodes: value.nodes, cursor };
}

// Storefront does not document a SKU filter. Enumerate the visible catalog with
// explicit limits, and discard all matches if the scan cannot complete.
export async function findSkuMatches(query, skus) {
  const matches = new Map(skus.map(sku => [sku, []]));
  const products = new Set();
  const variantIds = new Set();
  let requests = 0;
  async function request(document, variables) {
    if (++requests > MAX_CATALOG_REQUESTS) throw new Error("Catalog exceeds lookup limits.");
    const result = await query(document, { variables });
    if (result?.errors?.length || !result?.data) throw new Error("Catalog lookup unavailable.");
    return result.data;
  }
  function addVariants(product, nodes) {
    for (const variant of nodes) {
      if (!/^gid:\/\/shopify\/ProductVariant\/[0-9]+$/.test(variant.id) || variantIds.has(variant.id) ||
          (variant.sku !== null && typeof variant.sku !== "string") || typeof variant.title !== "string" ||
          typeof variant.availableForSale !== "boolean" || typeof variant.requiresComponents !== "boolean") {
        throw new Error("Invalid variant data.");
      }
      variantIds.add(variant.id);
      if (variantIds.size > MAX_CATALOG_VARIANTS) throw new Error("Catalog exceeds lookup limits.");
      if (!matches.has(variant.sku)) continue;
      matches.get(variant.sku).push({
        id: variant.id, variantId: variant.id, sku: variant.sku,
        title: product.title, variantTitle: variant.title,
        unavailable: !variant.availableForSale || variant.requiresComponents || product.isGiftCard || product.requiresSellingPlan,
      });
    }
  }
  const productCursors = new Set();
  let after = null;
  do {
    const result = await request(catalogQuery, { after });
    const current = page(result.products, after, productCursors);
    for (const product of current.nodes) {
      if (!/^gid:\/\/shopify\/Product\/[0-9]+$/.test(product.id) || products.has(product.id) ||
          typeof product.title !== "string" || typeof product.isGiftCard !== "boolean" ||
          typeof product.requiresSellingPlan !== "boolean") throw new Error("Invalid product data.");
      products.add(product.id);
      if (products.size > MAX_CATALOG_PRODUCTS) throw new Error("Catalog exceeds lookup limits.");
      const cursors = new Set();
      let variants = page(product.variants, null, cursors);
      addVariants(product, variants.nodes);
      while (variants.cursor) {
        const variantAfter = variants.cursor;
        const next = await request(variantsQuery, { id: product.id, after: variantAfter });
        if (next.product?.id !== product.id) throw new Error("Product response mismatch.");
        variants = page(next.product.variants, variantAfter, cursors);
        addVariants(product, variants.nodes);
      }
    }
    after = current.cursor;
  } while (after);
  return matches;
}

export async function reviewQuickOrder(query, input) {
  const rows = validateRows(input);
  const grouped = new Map();
  for (const row of rows) {
    if (row.error) continue;
    const existing = grouped.get(row.sku) ?? [];
    existing.push(row);
    grouped.set(row.sku, existing);
  }
  for (const group of grouped.values()) {
    if (group.reduce((sum, row) => sum + row.quantity, 0) > MAX_QUANTITY) {
      for (const row of group) row.error = "Combined SKU quantity exceeds 100,000.";
    }
  }
  const skus = [...grouped].filter(([, group]) => !group.some(row => row.error)).map(([sku]) => sku);
  let matches;
  try { matches = skus.length ? await findSkuMatches(query, skus) : new Map(); }
  catch {
    for (const row of rows) if (!row.error) row.error = "Catalog lookup incomplete. Try again or contact your supplier.";
    return { rows, basket: [] };
  }
  const basket = [];
  for (const sku of skus) {
    const group = grouped.get(sku);
    const candidates = matches.get(sku);
    if (candidates.length !== 1 || candidates[0].unavailable) {
      const error = candidates.length === 0 ? "SKU not found in visible catalog." :
        candidates.length > 1 ? "Ambiguous SKU: multiple variants match." : "Variant unavailable or requires manual selection.";
      for (const row of group) row.error = error;
      continue;
    }
    const { unavailable, ...candidate } = candidates[0];
    const quantity = group.reduce((sum, row) => sum + row.quantity, 0);
    for (const row of group) row.note = group.length > 1 ? "Duplicate rows combined." : "Ready for review.";
    basket.push({ ...candidate, quantity, maxQuantity: MAX_QUANTITY, status: "unverified", reason: "Company catalog availability needs verification" });
  }
  return { rows, basket };
}
