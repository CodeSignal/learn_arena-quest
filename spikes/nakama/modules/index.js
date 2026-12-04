function InitModule(ctx, logger, nk, initializer) {
  initializer.registerRpc('hello', rpcHello);
  logger.info('spike hello rpc registered');
}

function rpcHello(ctx, logger, nk, payload) {
  return JSON.stringify({ ok: true, runtime: 'js' });
}
