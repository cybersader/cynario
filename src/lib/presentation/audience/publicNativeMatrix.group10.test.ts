// @vitest-environment jsdom
import { registerPublicNativeMatrixGroup } from './publicNativeMatrixHarness';
registerPublicNativeMatrixGroup('10', import.meta.url);
