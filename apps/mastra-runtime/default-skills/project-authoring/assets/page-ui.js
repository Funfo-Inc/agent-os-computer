// Agent OS Page UI. Each sheet owns its controls, even when other sheets use the same template.
document.addEventListener("DOMContentLoaded", () => {
  const mark = (el,on) => el.setAttribute("aria-pressed",String(on));
  const each = (root,selector,fn) => root.querySelectorAll(selector).forEach(fn);
  const make = (name,text) => {
    const node=document.createElement(name);
    if (text!==undefined) node.textContent=text;
    return node;
  };
  function words(root) {
    const lang=root.closest("[lang]")?.lang || navigator.language;
    const pick=(en,ja,zh)=>/^ja/i.test(lang)?ja:/^zh/i.test(lang)?zh:en;
    return {pick,locale:pick("en-US","ja-JP","zh-CN")};
  }
  function calendar(box) {
    const {locale,pick}=words(box);
    const modes=make("div");
    modes.className="seg";
    const nav=make("div");
    nav.className="between month";
    const presets=make("div");
    presets.className="row presets";
    const result=make("div");
    result.className="date-result between wrap";
    const output=make("output"), count=make("span");
    count.className="duration badge accent";
    result.append(output,count);
    const button=(label,handler)=>{
      const b=make("button",label);
      b.type="button";
      b.onclick=handler;
      return b;
    };
    const prev=button("‹",()=>draw(moveMonth(cursor,-1)));
    const next=button("›",()=>draw(moveMonth(cursor,1)));
    prev.className=next.className="square outline";
    prev.setAttribute("aria-label",pick("Previous month","前月","上个月"));
    next.setAttribute("aria-label",pick("Next month","翌月","下个月"));
    const month=make("select"),year=make("select");
    month.setAttribute("aria-label",pick("Month","月","月"));
    year.setAttribute("aria-label",pick("Year","年","年"));
    nav.append(prev,month,year,next);
    const grid=make("table");
    grid.className="date-grid";
    grid.setAttribute("role","grid");
    const headings=grid.createTHead().insertRow(),body=grid.createTBody();
    const time=make("label",pick("Local time ","現地時刻 ","当地时间 "));
    time.className="local-time small";
    const input=make("input");
    input.type="time";
    input.className="field";
    input.value=box.dataset.time || "09:00";
    time.append(input);
    box.classList.add("stack");
    box.append(modes,nav,grid,presets,result);

    // Store civil days as day numbers. Local midnight can skip or repeat an hour.
    const day = (year,month,date=1) => Date.UTC(year,month,date)/86400000;
    const parts = n => new Date(n*86400000);
    const format = (n,options) => parts(n).toLocaleDateString(locale,{...options,timeZone:"UTC"});
    function today() {
      const local = new Date();
      return day(local.getFullYear(),local.getMonth(),local.getDate());
    }
    for(let i=0;i<7;i++) headings.append(make("th",format(day(2024,0,1+i),{weekday:"short"})));
    const min = day(1900,0), max = day(2100,11,31);
    for(let i=0;i<12;i++) month.add(new Option(format(day(2026,i),{month:"long"}),i));
    for(let i=1900;i<=2100;i++) year.add(new Option(String(i),i));

    function parseDate(value,fallback) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
      const [y,m,d]=value.split("-").map(Number);
      const n=day(y,m-1,d);
      return n>=min && n<=max && parts(n).getUTCMonth()===m-1 && d>0 ? n : fallback;
    }
    let mode=box.dataset.calendar==="single"?"single":"range";
    let start=parseDate(box.dataset.start,today()), cursor=start;
    let end=mode==="single"?start:Math.max(start,parseDate(box.dataset.end,start));
    function moveMonth(n,offset) {
      const date=parts(n), y=date.getUTCFullYear(), m=date.getUTCMonth()+offset;
      return Math.min(day(y,m,date.getUTCDate()),day(y,m+1,0));
    }
    function summary() {
      const fmt=new Intl.DateTimeFormat(locale,{year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
      output.textContent=end===null ? fmt.format(parts(start)) : fmt.formatRange(parts(start),parts(end));
      const days=end-start+1;
      count.textContent=mode==="single" ? input.value :
        end===null ? pick("Pick end date","終了日を選択","选择结束日期") :
        pick(days+(days===1?" day":" days"),days+"日間",days+" 天");
    }
    function draw(n,focus=false) {
      cursor=Math.min(max,Math.max(min,n));
      const date=parts(cursor), m=date.getUTCMonth(), y=date.getUTCFullYear();
      const first=day(y,m), last=day(y,m+1,0);
      const firstCell=first-(parts(first).getUTCDay()+6)%7;
      const current=today();
      month.value=m;
      year.value=y;
      prev.disabled=first===min;
      next.disabled=last===max;
      grid.setAttribute("aria-multiselectable",String(mode==="range"));
      body.replaceChildren();
      for(let rowStart=firstCell;rowStart<=last;rowStart+=7) {
        const row=body.insertRow();
        for(let d=rowStart;d<rowStart+7;d++) {
          const cell=row.insertCell(), b=document.createElement("button");
          const edge=d===start || d===end;
          const selected=edge || (end!==null && d>start && d<end);
          cell.setAttribute("aria-selected",String(selected));
          if(selected && start!==end && end!==null) {
            cell.classList.add("range");
            if(edge) cell.classList.add(d===start?"start":"end");
          }
          b.dataset.day=d;
          b.disabled=d<min || d>max;
          b.tabIndex=d===cursor?0:-1;
          b.textContent=parts(d).getUTCDate();
          b.classList.toggle("outside",d<first || d>last);
          b.classList.toggle("selected",edge);
          if(d===current) b.setAttribute("aria-current","date");
          b.setAttribute("aria-label",format(d,{dateStyle:"full"}));
          mark(b,selected);
          cell.append(b);
        }
      }
      if(focus) body.querySelector('[tabindex="0"]').focus({preventScroll:true});
    }
    function select(d,last) {
      start=d; end=last;
      summary();
      draw(d);
    }
    body.onclick = e=>{
      if(!e.target.matches("button")) return;
      const d=Number(e.target.dataset.day);
      if(mode==="single") start=end=d;
      else if(end!==null) { start=d; end=null }
      else [start,end]=[Math.min(start,d),Math.max(start,d)];
      summary();
      draw(d,true);
    };
    body.onkeydown = e=>{
      if(!e.target.matches("button")) return;
      const d=Number(e.target.dataset.day), col=e.target.parentElement.cellIndex;
      const keys={ArrowLeft:d-1,ArrowRight:d+1,ArrowUp:d-7,ArrowDown:d+7,Home:d-col,End:d+6-col,
        PageUp:moveMonth(d,e.shiftKey?-12:-1),PageDown:moveMonth(d,e.shiftKey?12:1)};
      if(!Object.hasOwn(keys,e.key)) return;
      e.preventDefault();
      draw(keys[e.key],true);
    };
    month.onchange=year.onchange=()=>draw(day(+year.value,+month.value));
    const single=button(pick("Single","日付","单日"),()=>switchMode("single"));
    const range=button(pick("Range","期間","范围"),()=>switchMode("range"));
    modes.append(single,range);
    const todayButton=button(pick("Today","今日","今天"),()=>select(today(),today()));
    presets.append(todayButton);
    for(const days of [7,30]) {
      presets.append(button(pick("Next "+days+" days",days+"日間","未来 "+days+" 天"),()=>select(today(),today()+days-1)));
    }
    each(presets,"button",b=>b.className="compact outline");
    presets.append(time);
    input.oninput=summary;
    function switchMode(value) {
      if(mode!==value) end=value==="single"?start:null;
      mode=value;
      mark(single,mode==="single");
      mark(range,mode==="range");
      time.hidden=mode!=="single";
      each(presets,"button",b=>b.hidden=b!==todayButton && mode==="single");
      select(start,end);
    }
    switchMode(mode);
  }



  function codeBlock(box) {
    const pre=box.querySelector("pre"), code=pre?.querySelector("code");
    if (!code) return;
    const text=code.textContent;
    const {pick}=words(box);
    const tools=make("div");
    tools.className="between snippet-tools";
    const actions=make("div");
    actions.className="row snippet-actions";
    const wrap=make("button",pick("Wrap","折り返す","换行"));
    const idle=pick("Copy","コピー","复制");
    const copy=make("button",idle);
    copy.className="primary";
    copy.setAttribute("aria-live","polite");
    wrap.className="outline";
    mark(wrap,false);
    wrap.onclick=()=>mark(wrap,pre.classList.toggle("wrapped"));
    const message=make("p");
    message.className="manual";
    message.setAttribute("role","status");
    actions.append(wrap,copy);
    tools.append(make("strong",box.dataset.code),actions);
    box.classList.add("card","snippet");
    box.prepend(tools);
    box.append(message);
    pre.tabIndex=0;
    let timeout;
    copy.onclick=async()=>{
      message.textContent="";
      try {
        await navigator.clipboard.writeText(text);
        clearTimeout(timeout);
        copy.textContent=pick("✓ Copied","✓ コピーしました","✓ 已复制");
        copy.dataset.copied="";
        timeout=setTimeout(()=>{ copy.textContent=idle; delete copy.dataset.copied },1800);
      } catch {
        pre.focus({preventScroll:true});
        window.getSelection()?.selectAllChildren(code);
        message.textContent=pick("Code selected. Press ⌘C or Ctrl+C, or choose Copy.","選択したコードを ⌘C または Ctrl+C でコピーできます。","已选中代码。按 ⌘C 或 Ctrl+C，或选择复制。");
      }
    };
    const content = document.createDocumentFragment();
    // Snippets are displayed as text, including HTML and script tags.
    const tokens = /"[^"\n]*"|'[^'\n]*'|\b(?:const|new|return|let|function)\b/g;
    text.split("\n").forEach((line,i)=>{
      if(i) content.append("\n");
      const number = document.createElement("span");
      number.className = "line-number";
      number.setAttribute("aria-hidden","true");
      content.append(number);
      let last = 0;
      for(const match of line.matchAll(tokens)) {
        const token = document.createElement("span");
        token.className = /^['"]/.test(match[0]) ? "literal" : "keyword";
        token.textContent = match[0];
        content.append(line.slice(last,match.index),token);
        last = match.index+match[0].length;
      }
      content.append(line.slice(last));
    });
    code.replaceChildren(content);
  }

  function checklist(box) {
    const inputs=[...box.querySelectorAll("input[type=checkbox]")];
    const draw=()=>{
      const done=inputs.filter(input=>input.checked).length;
      each(box,"output",node=>node.textContent=done+" / "+inputs.length);
      each(box,".track i",node=>node.style.width=(100*done/(inputs.length||1))+"%");
    };
    inputs.forEach(input=>{ input.classList.add("check"); input.addEventListener("change",draw) });
    each(box,"[data-reset]",button=>button.onclick=()=>{
      inputs.forEach(input=>input.checked=false);
      draw();
    });
    draw();
  }

  function timer(box) {
    const {pick}=words(box);
    const duration=Math.max(1,Math.round(Number(box.dataset.timer)||60));
    const clock=make("strong"), play=make("button"), reset=make("button",pick("Reset","リセット","重置"));
    clock.className="big";
    clock.setAttribute("role","timer");
    play.className="primary";
    reset.className="outline";
    const controls=make("div");
    controls.className="row wrap";
    controls.append(clock,play,reset);
    box.append(controls);
    let left=duration, interval=null, deadline;
    function stop() { clearInterval(interval); interval=null }
    function draw() {
      clock.textContent=Math.floor(left/60)+":"+String(left%60).padStart(2,"0");
      play.textContent=interval!==null ? pick("Pause","一時停止","暂停") :
        left>0 && left<duration ? pick("Resume","再開","继续") : pick("Start","開始","开始");
    }
    function tick() {
      left=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      if(!left) stop();
      draw();
    }
    play.onclick=()=>{
      if(interval!==null) { tick(); stop() }
      else {
        if(!left) left=duration;
        deadline=Date.now()+left*1000;
        interval=setInterval(tick,250);
      }
      draw();
    };
    reset.onclick=()=>{ stop(); left=duration; draw() };
    draw();
  }

  function tabs(box) {
    const buttons=[...box.querySelectorAll("[data-tab]")].filter(b=>b.closest("[data-tabs]")===box);
    function show(active) {
      buttons.forEach(b=>mark(b,b===active));
      each(box,"[data-panel]",panel=>{
        if(panel.closest("[data-tabs]")===box) panel.hidden=panel.dataset.panel!==active.dataset.tab;
      });
    }
    buttons.forEach(b=>b.onclick=()=>show(b));
    if(buttons.length) show(buttons.find(b=>b.getAttribute("aria-pressed")==="true")||buttons[0]);
  }

  function tableTools(box) {
    const table=box.querySelector("table"), body=table?.tBodies[0];
    if(!body) return;
    const rows=[...body.rows];
    const search=box.querySelector("input[type=search]");
    const size=Math.max(1,Math.floor(Number(box.dataset.tableTools)||rows.length));
    const {locale}=words(box);
    const sort=new Intl.Collator(locale,{numeric:true,sensitivity:"base"});
    let page=0;
    function draw() {
      const term=search?.value.trim().toLocaleLowerCase() || "";
      const matching=rows.filter(row=>row.textContent.toLocaleLowerCase().includes(term));
      const start=page*size;
      const visible=new Set(matching.slice(start,start+size));
      rows.forEach(row=>row.hidden=!visible.has(row));
      each(box,"output",node=>node.textContent=(visible.size?start+1+"–"+(start+visible.size):"0")+" / "+matching.length);
      each(box,"[data-prev]",b=>b.disabled=!page);
      each(box,"[data-next]",b=>b.disabled=start+size>=matching.length);
    }
    each(box,"th button",button=>{
      const cell=button.closest("th");
      const value=row=>row.cells[cell.cellIndex]?.dataset.value ?? row.cells[cell.cellIndex]?.textContent.trim() ?? "";
      button.onclick=()=>{
        const dir=cell.getAttribute("aria-sort")==="ascending"?-1:1;
        each(table,"th",th=>th.removeAttribute("aria-sort"));
        cell.setAttribute("aria-sort",dir===1?"ascending":"descending");
        rows.sort((a,b)=>{
          const x=value(a),y=value(b);
          return dir*(x && y && Number.isFinite(+x) && Number.isFinite(+y)?+x-+y:sort.compare(x,y));
        });
        body.append(...rows);
        page=0;
        draw();
      };
    });
    if(search) search.oninput=()=>{page=0;draw()};
    each(box,"[data-prev]",b=>b.onclick=()=>{page--;draw()});
    each(box,"[data-next]",b=>b.onclick=()=>{page++;draw()});
    draw();
  }


  function chart(box) {
    const {locale,pick}=words(box);
    const format=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
    const output=make("output"), plot=make("div"), controls=make("div"), message=make("small");
    const line=make("button",pick("Line","折れ線","折线"));
    const bars=make("button",pick("Bars","棒","柱形"));
    controls.className="seg";
    controls.append(line,bars);
    const top=make("div");
    top.className="between wrap";
    output.className="tone";
    top.append(output,controls);
    box.append(top,plot,message);
    let type=box.dataset.chart, points=[], lastView;
    const svg=(tag,attrs)=>{
      const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
      for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
      return el;
    };
    function draw() {
      plot.replaceChildren();
      const donut=type==="donut";
      const total=points.reduce((n,p)=>n+p.value,0);
      const max=Math.max(1,...points.map(p=>p.value));
      const label=n=>format.format(n)+(box.dataset.unit||"");
      output.textContent=points.length && !donut ? label(total) : "";
      controls.hidden=donut || !points.length;
      plot.hidden=!points.length;
      if(!points.length) return;
      const center=make("strong",label(total));
      const graph=svg("svg",{"aria-hidden":"true",viewBox:"0 0 100 100"});
      const ring=make("div"), list=make("div");
      if(donut) {
        plot.className="row";
        ring.dataset.donut="";
        ring.append(graph,center);
        list.className="stack grow";
        plot.append(ring,list);
      } else {
        mark(line,type==="line");
        mark(bars,type!=="line");
        plot.className=type==="line"?"line":"";
        plot.dataset.plot="";
        if(type==="line") {
          const xy=points.map((p,i)=>(100*(i+.5)/points.length)+","+(100-94*p.value/max)).join(" ");
          graph.setAttribute("preserveAspectRatio","none");
          const edge=50/points.length;
          graph.append(svg("polygon",{points:edge+",100 "+xy+" "+(100-edge)+",100",fill:"var(--tint)"}));
          graph.append(svg("polyline",{points:xy,fill:"none",stroke:"var(--brand)","stroke-width":3,"vector-effect":"non-scaling-stroke"}));
          plot.append(graph);
        }
      }
      let offset=0;
      points.forEach(({name,value},i)=>{
        const button=make("button");
        button.title=name+" · "+label(value);
        button.setAttribute("aria-label",button.title);
        mark(button,false);
        const text=make("span",name);
        if(donut) {
          const fraction=total?100*value/total:0;
          const color="color-mix(in srgb,var(--brand) "+(100-72*i/Math.max(1,points.length-1))+"%,white)";
          graph.append(svg("circle",{cx:50,cy:50,r:43,pathLength:100,fill:"none",stroke:color,
            "stroke-width":12,"stroke-dasharray":Math.max(0,fraction-.45)+" 100","stroke-dashoffset":-offset}));
          offset+=fraction;
          const dot=make("i");
          dot.className="dot";
          dot.style.background=color;
          button.className="row";
          button.append(dot,text,make("strong",format.format(fraction)+"%"));
          list.append(button);
        } else {
          const bar=make("i");
          bar.style.setProperty("--h",10*value/max+"em");
          if(type==="line") bar.style.setProperty("--point",(100-94*value/max)+"%");
          button.append(bar,text);
          plot.append(button);
        }
        button.onclick=()=>{
          const on=button.getAttribute("aria-pressed")!=="true";
          each(plot,"button",b=>mark(b,b===button&&on));
          output.textContent=on?button.title:(donut?"":label(total));
          center.textContent=label(on?value:total);
        };
      });
    }
    line.onclick=()=>{type="line";draw()};
    bars.onclick=()=>{type="bars";draw()};
    function render(rows,missing=false) {
      const limit=type==="donut"?6:12;
      const valid=rows.filter(p=>typeof p.name==="string" && p.name.trim() &&
        (typeof p.value==="number" || (typeof p.value==="string" && p.value.trim())) &&
        Number.isFinite(Number(p.value)) && Number(p.value)>=0);
      const next=valid.slice(0,limit).map(p=>({name:p.name,value:Number(p.value)}));
      const notice=missing ? pick("Table unavailable","テーブルを読み込めません","数据表不可用") :
        !next.length ? pick("No data to display","表示できるデータがありません","暂无可显示的数据") :
        next.length!==rows.length || rows.length>=500 ?
        pick("Partial data","一部のデータのみ","仅显示部分数据") : "";
      // The host pushes snapshots periodically. Leave focus and selection
      // alone when none of the displayed data changed.
      const view=JSON.stringify([next,notice]);
      if(view===lastView) return;
      if(lastView!==undefined) {
        plot.classList.remove("updated");
        requestAnimationFrame(()=>plot.classList.add("updated"));
      }
      lastView=view;
      points=next;
      message.textContent=notice;
      message.hidden=!notice;
      draw();
    }
    if(box.dataset.table) {
      controls.hidden=plot.hidden=true;
      message.textContent=pick("Waiting for Table data…","データを取得中…","正在读取数据…");
      addEventListener("message",e=>{
        if(e.source!==parent || e.data?.type!=="funfo:embed-data" || !Array.isArray(e.data.tables)) return;
        const table=e.data.tables.find(t=>t?.id===box.dataset.table);
        if(!table || table.title===null || !Array.isArray(table.rows)) return render([],true);
        render(table.rows.map(row=>({name:row?.cells?.[box.dataset.label],value:row?.cells?.[box.dataset.value]})));
      });
    } else {
      const items=[...box.querySelectorAll("li[data-value]")];
      render(items.map(li=>({name:li.textContent,value:li.dataset.value})));
      if(points.length) items.forEach(li=>li.hidden=true);
    }
  }

  each(document,"body > section.pui[data-sheet]",sheet=>{
    each(sheet,"[data-calendar]",calendar);
    each(sheet,"[data-code]",codeBlock);
    each(sheet,"[data-checklist]",checklist);
    each(sheet,"[data-tabs]",tabs);
    each(sheet,"[data-timer]",timer);
    each(sheet,"[data-chart]",chart);
    each(sheet,"[data-table-tools]",tableTools);
  });
  if(document.querySelector(".pui [data-chart][data-table]")) parent.postMessage({type:"funfo:embed-ready"},"*");
}, {once:true});
