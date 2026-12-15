// Exercise the difference between parsed JSON and the configuration the app consumes.
export const RAW_DEPLOY_CONFIG = JSON.stringify({
  branding: { productName: '  Gate Brand  ', accent: '999 0 0' },
  defaults: { theme: 'dark' },
});
export const VALIDATED_DEPLOY_CONFIG = {
  branding: { productName: 'Gate Brand' },
  defaults: { theme: 'dark' },
};
