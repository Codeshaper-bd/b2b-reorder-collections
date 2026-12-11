import test from "node:test";
import assert from "node:assert/strict";
import { setQuantity } from "../extensions/buyer-reorder/src/buyer-reorder.mjs";
import {
  parseCsv, readCsvFile, validateRows, reviewQuickOrder, findSkuMatches,
  catalogQuery, variantsQuery, MAX_CSV_BYTES, MAX_ROWS, MAX_QUANTITY,
} from "../extensions/buyer-reorder/src/quick-order.mjs";

const gid = (type, id) => `gid://shopify/${type}/${id}`;
const conn = (nodes, cursor = null) => ({ nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } });
const variant = (id, sku, extra = {}) => ({
  id: gid("ProductVariant", id), sku, title: "Default", availableForSale: true, requiresComponents: false, ...extra,
});
const product = (id, variants, extra = {}) => ({
  id: gid("Product", id), title: "Synthetic product", isGiftCard: false, requiresSellingPlan: false, variants, ...extra,
});
const response = (products, cursor = null) => ({ data: { products: conn(products, cursor) } });

function transport(...responses) {
  const requests = [];
  const query = async (document, options) => {
    assert.ok([catalogQuery, variantsQuery].includes(document));
    requests.push({ document, variables: options.variables });
    assert.ok(responses.length, "Unexpected request");
    return responses.shift();
  };
  return { query, requests };
}
const input = (sku, quantity = "1", row = 1) => ({ sku, quantity, row });

test("CSV parser supports BOM, CRLF, commas and escaped quotes", () => {
  const rows = parseCsv('\ufeffsku,quantity\r\n"ABC,12",3\r\n"A""B",4\r\n');
  assert.deepEqual(rows.map(row => [row.row, row.sku, row.quantity]), [[2, "ABC,12", "3"], [3, 'A"B', "4"]]);
});

test("CSV bad header, malformed quoting and empty data rejected", () => {
  for (const value of ["product,quantity\nA,1", 'sku,quantity\n"A,1', 'sku,quantity\n"A"x,1', 'sku,quantity\nA"B,1', "sku,quantity\n"]) {
    assert.throws(() => parseCsv(value));
  }
});

test("rows with missing or excess columns retained as row errors", () => {
  const rows = validateRows(parseCsv("sku,quantity\nA\nB,1,extra\nC,2"));
  assert.deepEqual(rows.map(row => Boolean(row.error)), [true, true, false]);
});

test("CSV byte and row limits fail closed", () => {
  assert.throws(() => parseCsv("sku,quantity\n" + "é".repeat(MAX_CSV_BYTES / 2)), /64 KB/);
  assert.throws(() => parseCsv("sku,quantity\n" + "A,1\n".repeat(MAX_ROWS + 1)), /100 data rows/);
  assert.equal(parseCsv("sku,quantity\n" + "A,1\n".repeat(MAX_ROWS)).length, MAX_ROWS);
});

test("file reader validates metadata, actual bytes, and UTF-8", async () => {
  const bytes = new TextEncoder().encode("sku,quantity\nA,2").buffer;
  const file = { name: "order.CSV", size: bytes.byteLength, arrayBuffer: async () => bytes };
  assert.equal((await readCsvFile([file]))[0].sku, "A");
  for (const files of [null, [], [file, file], [{...file, name: "order.exe"}], [{...file, size: 0}], [{...file, size: MAX_CSV_BYTES + 1}], [{...file, size: 1}]]) {
    await assert.rejects(readCsvFile(files));
  }
  await assert.rejects(readCsvFile([{name:"bad.csv",size:1,arrayBuffer:async()=>new Uint8Array([255]).buffer}]), /UTF-8/);
});

test("formula, control and bidi SKU injections rejected before lookup", async () => {
  const rows = ["=1+2", "+SUM(A1)", "-1", "@cmd", "  =cmd", "\tABC", "AB\u0000C", "AB\u202eC"].map((sku, i) => input(sku, "1", i+1));
  const result = await reviewQuickOrder(async () => assert.fail("no lookup"), rows);
  assert.equal(result.basket.length, 0);
  assert.ok(result.rows.every(row => row.error === "Unsafe SKU characters."));
});

test("invalid quantities and oversized SKU rejected; safe interior punctuation accepted", () => {
  const rows = ["0","-1","1.5","1e3","Infinity","=1","100001",""].map((quantity, i) => input("SKU", quantity, i+1));
  assert.ok(validateRows(rows).every(row => row.error));
  assert.ok(validateRows([input("A".repeat(129))])[0].error);
  assert.equal(validateRows([input("ABC-123", "0002")])[0].quantity, 2);
});

test("multiple valid input rows with same SKU merge into one review line", async () => {
  const { query, requests } = transport(response([product(1, conn([variant(1,"A")]))]));
  const result = await reviewQuickOrder(query, [input(" A ","2",1), input("A","3",2)]);
  assert.equal(result.basket.length, 1);
  assert.equal(result.basket[0].quantity, 5);
  assert.equal(result.basket[0].status, "unverified");
  assert.equal(result.rows[0].note, "Duplicate rows combined.");
  assert.deepEqual(requests[0].variables, { after: null });
});

test("aggregate overflow rejects every duplicate row before querying", async () => {
  const result = await reviewQuickOrder(async()=>assert.fail("no lookup"), [input("A",String(MAX_QUANTITY),1),input("A","1",2)]);
  assert.ok(result.rows.every(row=>row.error.includes("Combined")));
  assert.equal(result.basket.length, 0);
});

test("exact SKU matching rejects missing, ambiguous and unavailable candidates", async () => {
  const { query } = transport(response([
    product(1, conn([variant(1,"A"),variant(2,"B"),variant(3,"B",{availableForSale:false}),variant(4,"C",{availableForSale:false})])),
    product(2, conn([variant(5,"D")]), {isGiftCard:true}),
    product(3, conn([variant(6,"E",{requiresComponents:true})])),
    product(4, conn([variant(7,"F")]), {requiresSellingPlan:true}),
  ]));
  const result = await reviewQuickOrder(query, ["A","B","C","D","E","F","a","missing"].map((sku,i)=>input(sku,"1",i+1)));
  assert.deepEqual(result.basket.map(line=>line.sku), ["A"]);
  assert.match(result.rows[1].error,/Ambiguous/);
  assert.ok(result.rows.slice(2,6).every(row=>row.error.includes("unavailable")));
  assert.ok(result.rows.slice(6).every(row=>row.error.includes("not found")));
});

test("catalog pages and nested variant pages are searched before deciding uniqueness", async () => {
  const { query, requests } = transport(
    response([product(1,conn([variant(1,"A")],"v2"))],"p2"),
    {data:{product:{id:gid("Product",1),variants:conn([variant(2,"A")])}}},
    response([product(2,conn([variant(3,"B")]))]),
  );
  const result = await reviewQuickOrder(query,[input("A"),input("B","2",2)]);
  assert.match(result.rows[0].error,/Ambiguous/);
  assert.equal(result.basket[0].sku,"B");
  assert.deepEqual(requests[1].variables,{id:gid("Product",1),after:"v2"});
  assert.deepEqual(requests[2].variables,{after:"p2"});
});

test("partial result, repeated cursor and duplicate variant identity never return partial matches", async () => {
  for (const responses of [
    [response([product(1,conn([variant(1,"A")]))],"p2"),{data:{products:conn([])},errors:[{message:"failed"}]}],
    [response([product(1,conn([variant(1,"A")]))],"p2"),response([product(2,conn([variant(2,"B")]))],"p2")],
    [response([product(1,conn([variant(1,"A"),variant(1,"A")]))])],
  ]) {
    const {query}=transport(...responses);
    const result=await reviewQuickOrder(query,[input("A")]);
    assert.equal(result.basket.length,0);
    assert.match(result.rows[0].error,/incomplete/);
  }
});

test("product count bound prevents incomplete catalog from appearing unique", async () => {
  const products = Array.from({length:501},(_,i)=>product(i+1,conn([variant(i+1,"A")])));
  const {query}=transport(response(products));
  await assert.rejects(findSkuMatches(query,["A"]),/lookup limits/);
});

test("quick order basket quantity cap survives editing", async () => {
  const { query } = transport(response([product(1, conn([variant(1,"A")]))]));
  const { basket } = await reviewQuickOrder(query,[input("A")]);
  assert.equal(setQuantity(basket,basket[0].id,MAX_QUANTITY)[0].quantity,MAX_QUANTITY);
  assert.throws(()=>setQuantity(basket,basket[0].id,MAX_QUANTITY+1),/valid whole quantity/);
});
