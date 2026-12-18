declare namespace App {
  interface Locals {
    /** Set by middleware after the preview secret has been checked. */
    isPreview: boolean;
    /** The page's language, set by the page before it renders so that Layout and cards can read it. */
    lang?: import('./lib/lang').Lang;
  }
}

// tsc alone cannot resolve .astro files, which tests import to render them with the container API.
declare module '*.astro' {
  const component: import('astro/runtime/server/index.js').AstroComponentFactory;
  export default component;
}
