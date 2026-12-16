/**
 * Build an element. `props` is assigned onto the element; `testid` becomes data-testid,
 * `attrs` is set with setAttribute and `dataset` is merged into element.dataset.
 */
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  const { testid, attrs, dataset, ...rest } = props;
  Object.assign(e, rest);
  if (testid) e.dataset.testid = testid;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (dataset) Object.assign(e.dataset, dataset);
  e.append(...kids);
  return e;
}

/** Parse a TRUSTED constant SVG string. Never pass offer or user data. */
export function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}
