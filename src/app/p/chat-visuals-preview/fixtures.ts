export type PreviewFixture = {
  kind: "map" | "html" | "products";
  title: string;
  path: string;
  content: string;
  prompt: string;
  takeaway: string;
};

// Same action palette as the composer. Host tokens win; fallbacks keep the
// downloaded, standalone HTML useful without its parent app.
const visualControlsCss = `
:root{color-scheme:light;--action:var(--button-primary-background,linear-gradient(115deg,#459fa5,#4a94da));--action-fg:var(--button-primary-foreground,#fff);--action-color:var(--button-primary-end,#4a94da);--action-tint:color-mix(in srgb,var(--action-color) 12%,var(--bg));--action-ink:color-mix(in srgb,var(--action-color) 65%,var(--fg))}
.dark{color-scheme:dark}
.primary-action{background:var(--action);color:var(--action-fg);border-color:transparent;border-radius:8px}
.primary-action:hover{filter:brightness(1.04);border-color:transparent}
:focus-visible{outline:2px solid var(--action-color);outline-offset:2px}
select{appearance:none;min-height:36px;border:1px solid var(--line);border-radius:8px;background-color:var(--bg);color:var(--fg);padding:0 30px 0 10px;font:12px system-ui;cursor:pointer;background-image:url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><path d="m3 4.5 3 3 3-3" fill="none" stroke="%23808080" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');background-repeat:no-repeat;background-position:right 10px center}
select:hover,select:open{border-color:var(--action-color);background-color:var(--action-tint)}
@supports(appearance:base-select){
select,select::picker(select){appearance:base-select}
select{display:inline-flex;align-items:center;justify-content:space-between;background-image:none;padding:0 10px;gap:14px}
select::picker-icon{content:"";width:6px;height:6px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(45deg);margin-top:-3px}
select::picker(select){margin-top:4px;padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);box-shadow:0 4px 12px #0002;min-width:140px}
option{display:flex;align-items:center;gap:12px;min-height:32px;padding:6px 8px;border:0;border-radius:5px;background:transparent;color:var(--fg);font:12px system-ui}
option:checked{background:var(--action-tint);color:var(--action-ink);font-weight:500}
option:hover,option:focus{background:var(--action-tint);outline:none}
option::checkmark{order:1;margin-left:auto;color:var(--action-ink)}
}
@media(max-width:767px){select,option{min-height:40px}}
`;


// Mock quotes and variants for layout only, never purchase evidence.
// Listing photographs illustrate the named models; prices, sizes and eligibility
// below are design data, not assertions about the linked live listings.
const products = JSON.stringify({
  version: 1,
  title: "把日常，走出一点新意。",
  description: "黑粉配色，给日常多一点俏皮。按你新品优先的偏好，先选官方店的 WAVE RIDER 10。",
  checkedAt: "2026-11-08T14:16:00+09:00",
  // Verified ECB reference cross-rate, published 2026-11-06. Quotes remain mock.
  cnyExchangeRate: {
    cnyPerJpy: 7.4485 / 176.77,
    asOf: "2026-11-06",
    source: "欧洲央行 ECB",
    sourceUrl: "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
  },
  assumptions: ["设计样例 · 非实时报价", "新品优先，也看二手", "25.5 cm · 预算 ¥15,000", "日本收货 · 楽天カード"],
  offers: [
    {
      name: "Mizuno WAVE RIDER 10", site: "楽天市場", shop: "ミズノ公式オンライン楽天市場店",
      url: "https://item.rakuten.co.jp/mizunoshop/d1ga2104/",
      imageUrl: "https://tshop.r10s.jp/mizunoshop/cabinet/d1ga2104/sh_d1ga210451.jpg",
      condition: "新品", price: 12320, shipping: 0,
      points: [
        { label: "楽天会員 · 基础积分 1倍", amount: 112 },
        { label: "ショップポイントアップ · 店铺加赠 9倍", amount: 1008 },
        { label: "楽天カード · 普通奖励", amount: 123 },
        { label: "楽天カード · 特典奖励", amount: 112, limited: true },
        { label: "お買い物マラソン · 达到5家店时额外奖励", amount: 448, limited: true, conditional: true },
      ],
      details: ["黑色 × 粉色", "25.5 cm", "型番 D1GA210451"],
    },
    {
      name: "Mizuno WAVE RIDER 26 SW", site: "ヤフオク!", shop: "店铺卖家 · 示例",
      url: "https://auctions.yahoo.co.jp/jp/auction/c1245636067",
      imageUrl: "https://auctions.c.yimg.jp/images.auctions.yahoo.co.jp/image/dr000/auc0209/user/d4ed61411afd642cefb71f2327445725079df39cb5ce715c2296cf199f61132e/i-img1200x1200-1790144890992339dlrlgd8.jpg",
      condition: "未使用", price: 12800, shipping: 0,
      points: [],
      details: ["25.5 cm · 4E 宽楦", "即決 · 一口价"],
      note: "宽楦的另一种选择。未使用转售品，保修与退换条件需确认。",
    },
    {
      name: "Mizuno NEO ZEN", site: "メルカリ",
      url: "https://jp.mercari.com/item/m73196599623",
      imageUrl: "https://static.mercdn.net/item/detail/orig/photos/m73196599623_1.jpg",
      condition: "二手 · 有使用痕迹", price: 4640, shipping: 0, points: [],
      details: ["25.5 cm", "白色 × 蓝绿色", "匿名配送"],
      note: "二手的价格更低；有使用痕迹，购买前需要核实鞋底磨损。",
    },
  ],
  pick: 0,

});

export function chatVisualFixtures(): PreviewFixture[] {
  const map = JSON.stringify({
    version: 1,
    title: "Kyoto · an afternoon outdoors",
    description: "Four places to explore, from the river to the eastern hills. An illustrative itinerary for this design preview.",
    connectPlaces: true,
    places: [
      { name: "Kamogawa Delta", latitude: 35.0302, longitude: 135.7711, description: "The rivers meet here. Start with an open view of the water and the stepping stones.", sourceUrl: "https://www.openstreetmap.org/?mlat=35.0302&mlon=135.7711#map=16/35.0302/135.7711" },
      { name: "Heian Shrine", latitude: 35.0159, longitude: 135.7824, description: "A spacious courtyard and a bright vermilion gate in the Okazaki district." },
      { name: "Nanzen-ji", latitude: 35.0115, longitude: 135.7931, description: "Temple grounds at the foot of the hills, with a red-brick aqueduct running between the trees." },
      { name: "Maruyama Park", latitude: 35.0035, longitude: 135.7805, description: "Finish around the park's pond, with Gion a short distance to the west." },
    ],
  });
  const html = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#fff;--fg:#171717;--line:#e5e5e5;--muted:#737373;--soft:#fafafa}
.dark{--bg:#0a0a0a;--fg:#fafafa;--line:#262626;--muted:#a3a3a3;--soft:#171717}
*{box-sizing:border-box}body{margin:0;font:13px/1.6 system-ui;background:var(--bg);color:var(--fg)}
.fields{padding:4px 20px}label{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--line);min-height:44px}label:last-child{border:0}
label span{width:44px;flex-shrink:0;color:var(--muted);font-size:12px}input{min-width:0;width:100%;border:0;background:transparent;color:inherit;font:inherit;padding:12px 0;outline-offset:2px}
.message{border-top:1px solid var(--line);padding:20px}textarea{display:block;resize:vertical;width:100%;min-height:215px;border:0;background:transparent;color:inherit;font:inherit;line-height:1.8;padding:0;outline-offset:6px}
#preview{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;min-height:215px}footer{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 20px;border-top:1px solid var(--line)}
footer span{color:var(--muted);font-size:11px}button{flex-shrink:0;border:1px solid var(--line);border-radius:6px;padding:0 12px;min-height:36px;background:var(--soft);color:var(--fg);font:500 12px system-ui;cursor:pointer}
button:hover{border-color:var(--muted)}[hidden]{display:none!important}@media(max-width:767px){button{min-height:40px}}
${visualControlsCss}
</style></head><body>
<div class="fields"><label><span>To</span><input aria-label="To" type="email" placeholder="friend@example.com"></label><label><span>Subject</span><input aria-label="Subject" value="An afternoon in Kyoto?"></label></div>
<div class="message"><textarea id="body" aria-label="Email message">Hi,

Would you like to spend an afternoon exploring Kyoto together? I’m thinking we could start by the Kamogawa Delta, then wander over to Heian Shrine, Nanzen-ji, and Maruyama Park.

We can take our time and stop wherever looks interesting. Let me know what day works for you!

See you soon</textarea><div id="preview" hidden></div></div>
<footer><span>Draft · changes stay in this preview</span><button class="primary-action" id="toggle" type="button" aria-pressed="false">Preview email</button></footer>
<script>
const toggle=document.getElementById('toggle'),body=document.getElementById('body'),preview=document.getElementById('preview');
toggle.addEventListener('click',()=>{const show=preview.hidden;preview.textContent=body.value;preview.hidden=!show;body.hidden=show;toggle.textContent=show?'Edit draft':'Preview email';toggle.setAttribute('aria-pressed',String(show));});
</script></body></html>`;
  return [
    {
      kind: "map", title: "Kyoto · an afternoon outdoors", content: map,
      path: "users/preview/workspace/sample/outputs/kyoto.map.json",
      prompt: "Plan an afternoon outdoors in Kyoto. Show the places on a map.",
      takeaway: "Start by the river, then explore the eastern side of the city. Select a pin for details, or play the tour to step through the stops. The dotted lines show their order.",
    },
    {
      kind: "html", title: "An invitation to Kyoto", content: html,
      path: "users/preview/workspace/sample/outputs/kyoto-invitation.html",
      prompt: "Draft an email inviting a friend along. Let me edit and preview it here.",
      takeaway: "You can edit the recipient, subject, and message, then preview the draft. Nothing has been sent.",
    },
    {
      kind: "products", title: "把日常，走出一点新意。", content: products,
      path: "users/preview/workspace/sample/outputs/mizuno-running.products.json",
      prompt: "想买好看的美津浓鞋，25.5cm，含运费预算一万五日元。新品优先，二手也可以看看。选好后你替我买。",
      takeaway: "示例推荐：楽天官方店的 WAVE RIDER 10，本次实付¥12,320，返1,355积分，计入后为¥10,965。选好后由我核实库存、领取适用优惠券并准备订单，最终金额确认后再替你买。候选按示例偏好筛选；这是设计样例，报价、规格和资格均需重新核实。",
    },
    {
      kind: "html", title: "Weekly sales overview", content: dashboardHtml,
      path: "users/preview/workspace/sample/outputs/sales-dashboard.html",
      prompt: "Build a compact sales dashboard with a chart. Let me compare weeks and filter by sales channel. Use sample data for now.",
      takeaway: "Change the week or sales channel to update the totals and chart. This example uses sample data; it is not connected to live sales.",
    },
  ];
}

const dashboardHtml = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{--bg:#fff;--fg:#171717;--line:#e5e5e5;--muted:#737373;--soft:#f5f5f5}
.dark{--bg:#0a0a0a;--fg:#fafafa;--line:#262626;--muted:#a3a3a3;--soft:#171717}
*{box-sizing:border-box}body{margin:0;padding:20px;font:12px/1.5 system-ui;background:var(--bg);color:var(--fg)}
header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px}h2{font-size:14px;letter-spacing:-.2px;font-weight:600;margin:0}p{margin:4px 0 0;color:var(--muted);font-size:11px}.filters{display:flex;gap:6px;flex-wrap:wrap}
select{min-height:36px;max-width:100%;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);padding:0 8px;font:12px system-ui}
.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:20px 0;border-bottom:1px solid var(--line)}.metric span{display:block;font-size:11px;color:var(--muted)}.metric strong{display:block;margin-top:4px;font-size:23px;letter-spacing:-.7px;font-weight:600;font-variant-numeric:tabular-nums}
figure{margin:20px 0}figcaption{display:flex;justify-content:space-between;gap:12px;font-size:12px;font-weight:500}figcaption span{font-size:10px;font-weight:400;color:var(--muted)}
.chart{display:flex;gap:12px;list-style:none;margin:16px 0 0;padding:0;height:130px}.chart li{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:8px}.track{display:flex;align-items:end;width:100%;height:105px;border-bottom:1px solid var(--line)}.bar{width:100%;max-width:48px;margin:auto auto 0;background:var(--fg);border-radius:3px 3px 0 0}.chart .day{font-size:10px;color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:11px}th,td{padding:9px 0;text-align:right;font-variant-numeric:tabular-nums}th{font-size:10px;color:var(--muted);font-weight:400;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left}td{border-bottom:1px solid var(--line)}tfoot td{font-weight:600;border:0}#insight{margin-top:12px} :focus-visible{outline:2px solid var(--muted);outline-offset:2px}
@media(max-width:480px){body{padding:16px}.metric strong{font-size:18px}.chart{gap:8px}select{min-height:40px}}
${visualControlsCss}
.bar{background:var(--action)}
</style></head><body>
<header><div><h2>Weekly sales</h2><p>Sample data · JPY</p></div><div class="filters"><select id="period" aria-label="Week"><option value="current">This week</option><option value="previous">Last week</option></select><select id="channel" aria-label="Sales channel"><option value="all">All channels</option><option value="dine">Dine-in</option><option value="takeaway">Takeaway</option></select></div></header>
<div class="metrics" aria-live="polite"><div class="metric"><span>Revenue</span><strong id="revenue"></strong></div><div class="metric"><span>Orders</span><strong id="orders"></strong></div><div class="metric"><span>Average order</span><strong id="average"></strong></div></div>
<figure><figcaption>Revenue by day<span>Mon–Sun</span></figcaption><ol class="chart" id="chart" aria-label="Daily revenue"></ol></figure>
<table><thead><tr><th>Channel</th><th>Orders</th><th>Revenue</th></tr></thead><tbody id="rows"></tbody></table><p id="insight"></p>
<script>
const data={current:{dine:{sales:[18200,21000,19400,26800,31200,39400,35600],orders:[12,14,13,16,20,24,22]},takeaway:{sales:[7200,8400,9600,8800,12000,14400,12800],orders:[9,11,12,11,15,18,16]}},previous:{dine:{sales:[16400,19800,18200,22100,28700,34200,31800],orders:[11,13,12,14,18,22,20]},takeaway:{sales:[6800,7200,8000,8400,10400,12800,11200],orders:[8,9,10,10,13,16,14]}}};
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'JPY',maximumFractionDigits:0});
const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],names={dine:'Dine-in',takeaway:'Takeaway'},sum=a=>a.reduce((x,y)=>x+y,0);
function render(){const week=data[document.getElementById('period').value],selection=document.getElementById('channel').value,keys=selection==='all'?['dine','takeaway']:[selection],daily=days.map((_,i)=>sum(keys.map(k=>week[k].sales[i]))),revenue=sum(daily),orders=sum(keys.map(k=>sum(week[k].orders)));
document.getElementById('revenue').textContent=money.format(revenue);document.getElementById('orders').textContent=orders;document.getElementById('average').textContent=money.format(revenue/orders);
const chart=document.getElementById('chart');chart.replaceChildren();daily.forEach((value,i)=>{const li=document.createElement('li'),track=document.createElement('div'),bar=document.createElement('div'),label=document.createElement('span');li.setAttribute('aria-label',days[i]+': '+money.format(value));li.title=days[i]+': '+money.format(value);track.className='track';bar.className='bar';bar.style.height=(value/Math.max(...daily)*100)+'%';label.className='day';label.textContent=days[i];track.append(bar);li.append(track,label);chart.append(li)});
const rows=document.getElementById('rows');rows.replaceChildren();keys.forEach(k=>{const row=document.createElement('tr');[names[k],sum(week[k].orders),money.format(sum(week[k].sales))].forEach(value=>{const cell=document.createElement('td');cell.textContent=String(value);row.append(cell)});rows.append(row)});
document.getElementById('insight').textContent='Weekend sales account for '+Math.round((daily[5]+daily[6])/revenue*100)+'% of the selected week.';}
document.getElementById('period').addEventListener('change',render);document.getElementById('channel').addEventListener('change',render);render();
</script></body></html>`;
