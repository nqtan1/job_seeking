/** Vietnamese for the eager catalogs, as one chunk loaded when French is on (see `loadLang`). */
export default import.meta.glob<Record<string, string>>('./messages/vi/*.ts', {
  eager: true,
  import: 'default',
})
