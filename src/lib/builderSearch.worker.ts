import { createBuilderSearch, type SearchRequest, type SearchResponse } from './builderSearch';

const search = createBuilderSearch();

self.addEventListener('message', ({ data }: MessageEvent<SearchRequest>) => {
  const { id, update, options, replace } = data;
  let response: SearchResponse;
  try {
    if (update) search.sync(update.upsert, update.remove);
    response = replace
      ? { id, plan: search.preview(options, replace) }
      : { id, results: search.search(options) };
  } catch (error) {
    response = { id, error: error instanceof Error ? error.message : 'Search could not finish.' };
  }
  self.postMessage(response);
});
