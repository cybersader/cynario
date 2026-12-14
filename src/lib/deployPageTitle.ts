// Browser-title branding only. Canonical URLs and build-time metadata keep the
// public SEO policy; productName has already passed deploy-config validation.
export function deployPageTitle(title: string, productName?: string): string {
  if (!productName) return title;
  const suffix = ' | Cynario';
  if (title.endsWith(suffix)) {
    return `${title.slice(0, -suffix.length)} | ${productName}`;
  }
  if (title.startsWith('Cynario: ')) {
    return `${productName}${title.slice('Cynario'.length)}`;
  }
  return title;
}
