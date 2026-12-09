(() => {
  const canonical = s => s.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const normalize = s => s.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  function parse(prompt) {
    const tokens = [];
    const re = /(?<![\w@])@(?:\{([^{}\n]+)\}|(\d{4})(?![\w]))/g;
    let last = 0;
    for (const m of prompt.matchAll(re)) {
      if (m.index > last) tokens.push({kind:'text', text:prompt.slice(last,m.index)});
      const title = m[1]?.trim();
      if (m[1] && !title) throw Error('Empty screen title.');
      tokens.push({kind:'mention', raw:m[0], id:m[2], title, query:m[2] || title.split(/\s+/)[0]});
      last = m.index+m[0].length;
    }
    if (last < prompt.length) tokens.push({kind:'text',text:prompt.slice(last)});
    // Never silently treat malformed numeric references as ordinary text.
    for (const t of tokens) if (t.kind==='text' && /(?<![\w@])@(?:\d|\{)/.test(t.text)) throw Error('Malformed reference. Use @0001 or @{Exact screen title}.');
    return tokens;
  }
  function matches(ref, label) {
    label = normalize(label).replace(/^@/, '');
    return ref.title ? label === normalize(ref.title) : label.startsWith(ref.id) && (label.length===ref.id.length || /[\s|:·—–-]/.test(label[ref.id.length]));
  }
  function choose(ref, options) {
    const hits=options.filter(o=>matches(ref,o.label));
    if (hits.length!==1) return {status:hits.length?'ambiguous':'missing',hits};
    return {status:'unique',option:hits[0]};
  }
  const api={parse,matches,choose,normalize,canonical};
  globalThis.StitchCore=api;
  if (typeof module!=='undefined') module.exports=api;
})();
