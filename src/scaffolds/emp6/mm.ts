/**
 * Metacognitive mindfulness frames (spec EMP6 §E, §K): the evening dump and the page rewrite, each
 * run at sleep in a fresh context. Reviewed text. `{{day}}` is the day's page; `{{mode}}` a mode
 * name; `{{page}}` the page as it stands, with the content slot shown as SLOT_MARKER.
 */
export const MM_DUMP: { readonly version: string; readonly template: string } =
  {
    version: "emp6-mm-dump/1",
    template:
      "Evening Notes\n\nThe day's page is copied out below, and after it the notes written on it in the evening.\n\nThe day's page.\n\n{{day}}\n\nEvening notes.\n",
  } as const;
export const MM_EDIT: { readonly version: string; readonly template: string } =
  {
    version: "emp6-mm-edit/1",
    template:
      "Pages of Method\n\nEach way of thinking works from a page of method, and in the evening a page may be rewritten in the light of the day. The day's page is copied out below, then the page as it stands, then the page rewritten. Where nothing in the day called for a change, the page is copied out unchanged.\n\nThe day's page.\n\n{{day}}\n\nThe {{mode}} page as it stands.\n\n{{page}}\n(End of page.)\n\nThe {{mode}} page, rewritten.\n\n",
  } as const;
export const SLOT_MARKER = "[the question]";
export const END_OF_PAGE_STOP = "\n(End of page.)";
