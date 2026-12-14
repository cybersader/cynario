import { describe, expect, it } from 'vitest';
import { deployPageTitle } from './deployPageTitle';

const homeTitle = 'Cynario: Free Interactive Learning & Scenario Builder';

describe('deploy-config browser-title branding', () => {
  it('rebrands the approved homepage prefix without changing positioning copy', () => {
    expect(deployPageTitle(homeTitle, 'Acme Learning')).toBe(
      'Acme Learning: Free Interactive Learning & Scenario Builder'
    );
  });

  it('preserves the legacy page-title suffix behavior', () => {
    expect(deployPageTitle('About | Cynario', 'Acme Learning')).toBe('About | Acme Learning');
  });

  it.each([undefined, ''])(
    'leaves original titles unchanged for missing brand %s',
    (productName) => {
      expect(deployPageTitle(homeTitle, productName)).toBe(homeTitle);
      expect(deployPageTitle('Builder | Cynario', productName)).toBe('Builder | Cynario');
    }
  );

  it.each(['$&', '$$', "$'", '$`', '$1', 'Learning $& $$ $1'])(
    'inserts product name %s literally, never as a replacement pattern',
    (productName) => {
      expect(deployPageTitle(homeTitle, productName)).toBe(
        `${productName}: Free Interactive Learning & Scenario Builder`
      );
      expect(deployPageTitle('Builder | Cynario', productName)).toBe(`Builder | ${productName}`);
    }
  );

  it.each(['Cynario handbook', 'My Cynario story', 'About | Cynario Labs', 'Other — training'])(
    'does not rewrite an unrelated title: %s',
    (title) => {
      expect(deployPageTitle(title, 'Acme Learning')).toBe(title);
    }
  );

  it('does not replace Cynario appearing in page copy', () => {
    expect(deployPageTitle('Using Cynario | Cynario', 'Acme Learning')).toBe(
      'Using Cynario | Acme Learning'
    );
  });
});
