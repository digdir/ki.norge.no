// tsc checks .ts files only and cannot read .astro files. This lets a .ts module
// import an Astro component, as the open data module does to render page blocks.
declare module '*.astro' {
  const component: import('astro/runtime/server/index.js').AstroComponentFactory;
  export default component;
}
