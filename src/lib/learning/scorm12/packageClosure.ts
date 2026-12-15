import { parseAssetRef } from '@/lib/assets/assetRef';
import type { Scenario } from '@/types/scenario';

export interface PackageClosureIssue {
  nodeId: string;
  field: 'video.src' | 'video.poster' | 'slides.content';
  message: string;
}

const ABSOLUTE_OR_NETWORK_URL_RE = /^(?:https?:\/\/|\/\/|\/)/i;
const MARKDOWN_RESOURCE_RE = /!?(?:\[[^\]]*\])\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const HTML_RESOURCE_RE = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
const CSS_RESOURCE_RE = /\burl\(\s*["']?([^"')\s]+)["']?\s*\)/gi;
const SAFE_INLINE_SCHEMES = /^(?:asset:sha256-[0-9a-f]{64}|data:|blob:|#)/i;

/** Strict slice: any active media dependency that cannot be proven package-local blocks export. */
export function inspectScenarioPackageClosure(scenario: Scenario): PackageClosureIssue[] {
  const issues: PackageClosureIssue[] = [];
  for (const node of scenario.nodes ?? []) {
    const video = node.data?.video;
    if (video?.src && !parseAssetRef(video.src)) {
      issues.push({
        nodeId: node.id,
        field: 'video.src',
        message: 'Video source must be a canonical local asset reference for SCORM export.',
      });
    }
    if (video?.poster && !parseAssetRef(video.poster)) {
      issues.push({
        nodeId: node.id,
        field: 'video.poster',
        message: 'Video poster must be a canonical local asset reference for SCORM export.',
      });
    }

    if (
      (node.data?.sceneMode === 'slides' || node.data?.contentType === 'slides') &&
      slideHasUnclosedResource(node.data.content ?? '')
    ) {
      issues.push({
        nodeId: node.id,
        field: 'slides.content',
        message: 'Slides contain an external or root-relative resource that is not package-closed.',
      });
    }
  }
  return issues;
}

function slideHasUnclosedResource(content: string): boolean {
  for (const expression of [MARKDOWN_RESOURCE_RE, HTML_RESOURCE_RE, CSS_RESOURCE_RE]) {
    expression.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = expression.exec(content))) {
      const resource = match[1]?.trim();
      if (!resource || SAFE_INLINE_SCHEMES.test(resource)) continue;
      if (ABSOLUTE_OR_NETWORK_URL_RE.test(resource) || isRelativeResource(resource)) return true;
    }
  }
  return false;
}

function isRelativeResource(value: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return true;
  return (
    value === '.' ||
    value === '..' ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    !value.startsWith('#')
  );
}
