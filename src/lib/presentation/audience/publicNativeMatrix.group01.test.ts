// @vitest-environment jsdom
import { registerPublicNativeMatrixGroup } from './publicNativeMatrixHarness';
registerPublicNativeMatrixGroup('01', import.meta.url);
