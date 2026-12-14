import type { Scenario } from '@/types/scenario';
import type { ScenarioAssetDependency } from '@/lib/assets/scenarioBundle';
import type { LearningContent } from '@/lib/learning/contentKinds';
import type { ScormScorePolicy } from './projection';
import type { ContentFingerprint } from './identifiers';

export type { ContentFingerprint } from './identifiers';

export interface LearningPackageDescriptorV1 {
  format: 'cynario-learning-package/1';
  hostProfile: 'scorm-1.2';
  adapterVersion: 1;
  resumeCodecVersion: 1;
  runtime: {
    kind: 'cynario-player';
    version: string;
  };
  content: LearningContent;
  assetsManifest: 'content/asset-manifest.json';
  host: {
    scorePolicy: ScormScorePolicy;
  };
}

export interface PackageAssetManifestV1 {
  format: 'cynario-assets/1';
  assets: Array<{
    hash: string;
    path: `content/assets/${string}`;
    type: string;
    size: number;
    sha256: string;
    uses: Array<{
      contentId: string;
      nodeId: string;
      field: ScenarioAssetDependency['field'];
    }>;
  }>;
}

export interface Scorm12PackageMember {
  path: string;
  bytes: Uint8Array;
  compression?: 'deflate' | 'store';
}

export interface StrictAssetReadOptions {
  getAsset?: (hash: string) => Promise<Blob | null>;
  decodeRasterDimensions?: (
    url: string,
    blob: Blob
  ) => Promise<{ width: number; height: number } | null>;
}

export interface Scorm12PackageInput extends StrictAssetReadOptions {
  scenario: Scenario;
  contentKind?: 'scenario';
  fingerprint: ContentFingerprint;
  runtimeVersion: string;
  scorePolicy: ScormScorePolicy;
  /** Root shell emitted by the dedicated relative-base build. */
  indexHtml: Uint8Array | string;
  /** Dedicated build output. Every path must live below runtime/. */
  runtime: readonly Scorm12PackageMember[];
  /** Exactly the four locked package fonts, with paths below fonts/. */
  fonts: readonly Scorm12PackageMember[];
}

export interface Scorm12BuiltPackage {
  filename: string;
  bytes: Uint8Array;
  sha256: ContentFingerprint;
  compressedBytes: number;
  expandedBytes: number;
  descriptor: LearningPackageDescriptorV1;
  assetManifest: PackageAssetManifestV1;
  members: readonly string[];
}
