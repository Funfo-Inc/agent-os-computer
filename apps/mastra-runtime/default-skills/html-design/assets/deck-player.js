(() => {
  const deck = document.getElementById("deck");
  const slides = [...deck.querySelectorAll(".slide")];
  const counter = document.getElementById("counter");
  const previous = document.getElementById("previous");
  const next = document.getElementById("next");
  let current = 0;

  const fit = () => {
    const scale = Math.min(innerWidth / 1920, innerHeight / 1080);
    deck.style.transform = `translate(${(innerWidth - 1920 * scale) / 2}px,${(innerHeight - 1080 * scale) / 2}px) scale(${scale})`;
  };
  const show = (index) => {
    current = Math.max(0, Math.min(slides.length - 1, index));
    slides.forEach((slide, i) => {
      slide.classList.toggle("active", i === current);
      slide.setAttribute("aria-hidden", String(i !== current));
      slide.inert = i !== current;
    });
    counter.textContent = `${current + 1} / ${slides.length}`;
    previous.disabled = current === 0;
    next.disabled = current === slides.length - 1;
    try { history.replaceState(null, "", `#${current + 1}`); } catch {}
  };
  const audit = () => {
    const bad = [];
    slides.forEach((slide, i) => {
      const box = slide.getBoundingClientRect();
      const tolerance = 2 * box.width / 1920;
      const outside = (r) => r.width > 0 && (r.left < box.left - tolerance || r.top < box.top - tolerance || r.right > box.right + tolerance || r.bottom > box.bottom + tolerance);
      let clipped = [...slide.querySelectorAll("*:not(.notes)")].some((element) => {
        if (element.closest(".notes")) return false;
        return outside(element.getBoundingClientRect()) ||
          (element.scrollHeight > element.clientHeight + 2 && getComputedStyle(element).overflowY !== "visible" && element.namespaceURI !== "http://www.w3.org/2000/svg");
      });
      // A box can fit even when its glyphs escape it. Inspect the text as well.
      const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
      while (!clipped && walker.nextNode()) {
        if (!walker.currentNode.textContent.trim() || walker.currentNode.parentElement.closest(".notes")) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        clipped = [...range.getClientRects()].some(outside);
      }
      if (clipped) bad.push(i + 1);
    });
    document.documentElement.dataset.overflow = bad.join(",");
    document.documentElement.dataset.mediaErrors = [...deck.querySelectorAll("img")].filter(img => !img.complete || img.naturalWidth === 0).length;
    document.documentElement.dataset.audit = "complete";
    return bad;
  };

  previous.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  document.getElementById("notes-toggle").addEventListener("click", () => document.body.classList.toggle("show-notes"));
  addEventListener("resize", () => { fit(); audit(); });
  addEventListener("hashchange", () => show((parseInt(location.hash.slice(1), 10) || 1) - 1));
  addEventListener("keydown", (event) => {
    if (event.target.closest("input,textarea,select,button,a,[contenteditable=true]")) return;
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) show(current + 1);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) show(current - 1);
    else if (event.key === "Home") show(0);
    else if (event.key === "End") show(slides.length - 1);
    else if (event.key.toLowerCase() === "n") document.body.classList.toggle("show-notes");
    else if (event.key.toLowerCase() === "f") document.documentElement.requestFullscreen?.().catch(() => {});
    else return;
    event.preventDefault();
  });
  deck.addEventListener("click", (event) => {
    if (event.target.closest("a,button,details,summary,input,textarea,select,[contenteditable=true]")) return;
    const box = deck.getBoundingClientRect();
    show(current + (event.clientX < box.left + box.width / 3 ? -1 : 1));
  });
  window.deckAudit = audit;
  fit();
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
  Promise.all([document.fonts.ready, ...[...deck.querySelectorAll("img")].map(img => img.decode().catch(() => {}))]).then(audit);
})();
