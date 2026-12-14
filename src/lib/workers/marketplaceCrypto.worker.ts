import {
  handleMarketplaceCryptoWorkerRequest,
  type MarketplaceCryptoWorkerResponse,
} from '../encryptedMarketplaceArgon2';

interface WorkerScopeLike {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: MarketplaceCryptoWorkerResponse, transfer?: ArrayBuffer[]): void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

workerScope.addEventListener('message', (event) => {
  void handleMarketplaceCryptoWorkerRequest(event.data).then((response) => {
    if (response.type === 'derive-argon2id-result') {
      workerScope.postMessage(response, [response.key]);
      return;
    }
    workerScope.postMessage(response);
  });
});
