import './package.css';
import { mount } from 'svelte';
import ScormPackageShell from '@/components/learning/ScormPackageShell.svelte';
import { createScorm12PackageAssetResolver } from '@/lib/learning/scorm12/packageAssetResolver';
import { loadScorm12ScenarioPackage } from '@/lib/learning/scorm12/packageContent';
import { Scorm12Adapter } from '@/lib/learning/scorm12/adapter';

async function start(): Promise<void> {
  const target = document.getElementById('app');
  if (!target) throw new Error('Package shell mount target is missing.');

  try {
    const loaded = await loadScorm12ScenarioPackage();
    mount(ScormPackageShell as never, {
      target,
      props: {
        adapter: new Scorm12Adapter(),
        descriptor: loaded.descriptor,
        scenario: loaded.scenario,
        assetManifest: loaded.assets,
        assetResolver: createScorm12PackageAssetResolver(loaded.assets),
        scorePolicy: loaded.descriptor.host.scorePolicy,
      },
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'The package could not be loaded.';
    target.innerHTML = `<main class="package-error" role="alert"><h1>Unable to start this activity</h1><p>${escapeHtml(message)}</p></main>`;
  }
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char]!
  );
}

void start();
