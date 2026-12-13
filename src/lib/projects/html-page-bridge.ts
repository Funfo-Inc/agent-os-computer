/**
 * Runs in the opaque-origin Page frame. Switching sheets leaves the document
 * alive, so a ticking timer or a filter survives zoom and page turns.
 * The host only accepts display hints. A quote still needs a user action.
 */
export function htmlPageBridge(): string {
  return `<style>
  html,body{margin:0!important;padding:0!important;overflow:hidden!important}
  body>section[data-sheet]{width:100vw!important;height:100vh!important;box-sizing:border-box!important;margin:0!important;overflow:auto!important}
  body>section[data-sheet][hidden]{display:none!important}
  </style><script>(function(){
    let sheet, pending = false;
    function post(data) {
      if (sheet) parent.postMessage({type:"agent-os:sheet", id:sheet.dataset.sheet, ...data}, "*");
    }
    function measure() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function(){
        pending = false;
        if (sheet) post({overflow:sheet.scrollHeight > sheet.clientHeight + 1 || sheet.scrollWidth > sheet.clientWidth + 1});
      });
    }
    const mutations = new MutationObserver(measure);
    const resize = new ResizeObserver(measure);
    addEventListener("message", function(event){
      const data = event.data;
      if (event.source !== parent || !data || !document.body) return;
      if (data.type !== "agent-os:show-sheet" && data.type !== "agent-os:find-sheet") return;
      const all = Array.from(document.querySelectorAll("body > section[data-sheet]"));
      if (data.type === "agent-os:find-sheet" && typeof data.query === "string") {
        const terms = data.query.normalize("NFKC").toLowerCase().trim().split(/\\s+/);
        const found = all.find(function(node){
          const copy = node.cloneNode(true);
          copy.querySelectorAll("style,script,template,noscript,[hidden],[aria-hidden=true]").forEach(n => n.remove());
          const text = copy.textContent.normalize("NFKC").toLowerCase();
          return terms.every(term => text.includes(term));
        });
        if (found) post({found:found.dataset.sheet, query:data.query});
        return;
      }
      const next = all.find(node => node.dataset.sheet === data.id);
      if (!next) return;
      sheet = next;
      for (const node of all) node.hidden = node !== sheet;
      mutations.disconnect();
      mutations.observe(sheet,{subtree:true,childList:true,characterData:true,attributes:true});
      resize.disconnect();
      resize.observe(sheet);
      measure();
    });
    // A relative link in a framed document would replace this frame with
    // a raw file, losing the reader, its bridge and its Table subscriptions.
    document.addEventListener("click",function(event){
      const link = event.target.closest && event.target.closest("a[href]");
      if (!link || !sheet || !sheet.contains(link)) return;
      const href = link.getAttribute("href");
      if (!href || /^(?:[a-z]+:|[/#])/i.test(href) || !/\\.(?:html?|md)(?:#.*)?$/i.test(href)) return;
      event.preventDefault();
      post({link:href.split("#")[0]});
    });
    document.addEventListener("selectionchange",function(){
      const selection = getSelection();
      const inside = selection && sheet && sheet.contains(selection.anchorNode) && sheet.contains(selection.focusNode);
      post({text:inside ? selection.toString().trim().slice(0,2000) : ""});
    });
    document.addEventListener("load",measure,true);
    document.fonts && document.fonts.addEventListener("loadingdone",measure);
  })()</script>`;
}
