export function buildBinanceInlineWorkerBlobUrl(): string {
    const code = `
      var ws = null;
      var subscribedSymbols = [];
      var symbolMap = {};
      var nextSymbolId = 1;
      var sharedBuffer = null;
      var spscHeader = null;
      var spscData = null;
      var spscCapacity = 0;
      var spscMask = 0;
      var spscStride = 16;
      var queueMode = "SPSC";

      var atomicHeader = null;
      var atomicData = null;
      var atomicCapacity = 0;
      var atomicStride = 16;

      var TRANSFER_BATCH_SIZE = 64;
      var transferFloatArray = new Float64Array(TRANSFER_BATCH_SIZE * 16);
      var transferCount = 0;
      var transferTimer = null;
      var pendingJsonBatch = {};
      var jsonFlushTimer = null;
      var peerPort = null;
      var reconnectAttempts = 0;
      var reconnectTimer = null;

      function getSymbolId(sym) {
        if (symbolMap[sym]) return symbolMap[sym];
        symbolMap[sym] = nextSymbolId++;
        return symbolMap[sym];
      }

      function createError(msg, sym, code) {
        var isRate = code === 429 || code === 418;
        return {
          name: "OrderBookFetchError",
          message: isRate ? "Binance Rate limit exceeded (HTTP " + code + "): " + msg : msg,
          symbol: sym || "ALL",
          statusCode: code,
          isRateLimit: isRate,
          timestamp: Date.now()
        };
      }

      function isRateLimit(code, msg) {
        if (code === 429 || code === 418 || code === 1008 || code === 1013) return true;
        if (msg) {
          var l = String(msg).toLowerCase();
          if (l.indexOf("429") !== -1 || l.indexOf("418") !== -1 || l.indexOf("too many requests") !== -1 || l.indexOf("rate limit") !== -1) {
            return true;
          }
        }
        return false;
      }

      function flushTransferBatch() {
        if (transferCount === 0) return;
        var count = transferCount;
        transferCount = 0;
        var outView = transferFloatArray.slice(0, count * 16);
        self.postMessage({
          type: "TRANSFER_BATCH",
          count: count,
          stride: 16,
          buffer: outView.buffer,
          symbolMap: Object.assign({}, symbolMap)
        }, [outView.buffer]);
        transferFloatArray = new Float64Array(TRANSFER_BATCH_SIZE * 16);
      }

      function flushJsonBatch() {
        var list = [];
        for (var k in pendingJsonBatch) {
          list.push(pendingJsonBatch[k]);
        }
        pendingJsonBatch = {};
        if (list.length > 0) {
          self.postMessage({ type: "BATCH", tickers: list });
        }
      }

      function scheduleBatchFlush() {
        if (!sharedBuffer) {
          if (!transferTimer) {
            transferTimer = setTimeout(function() {
              transferTimer = null;
              flushTransferBatch();
            }, 16);
          }
          if (!jsonFlushTimer) {
            jsonFlushTimer = setTimeout(function() {
              jsonFlushTimer = null;
              flushJsonBatch();
            }, 16);
          }
        }
      }

      function writeToAtomicQueue(sym, p, pc, pcp, h, l, v, q, bp, bq, ap, aq, spBps, flags, uId, ts) {
        var symId = getSymbolId(sym);

        if (queueMode === "SPSC" && spscHeader && spscData) {
          var head = Atomics.load(spscHeader, 0);
          var cachedTail = spscHeader[1];
          if (head - cachedTail >= spscCapacity) {
            cachedTail = Atomics.load(spscHeader, 16);
            spscHeader[1] = cachedTail;
            if (head - cachedTail >= spscCapacity) {
              Atomics.add(spscHeader, 2, 1);
              return false;
            }
          }
          var slotIndex = head & spscMask;
          var dataOffset = slotIndex * spscStride;
          spscData[dataOffset + 0] = ts;
          spscData[dataOffset + 1] = symId;
          spscData[dataOffset + 2] = p;
          spscData[dataOffset + 3] = pc;
          spscData[dataOffset + 4] = pcp;
          spscData[dataOffset + 5] = h;
          spscData[dataOffset + 6] = l;
          spscData[dataOffset + 7] = v;
          spscData[dataOffset + 8] = q;
          spscData[dataOffset + 9] = bp || 0;
          spscData[dataOffset + 10] = bq || 0;
          spscData[dataOffset + 11] = ap || 0;
          spscData[dataOffset + 12] = aq || 0;
          spscData[dataOffset + 13] = spBps || 0;
          spscData[dataOffset + 14] = flags || 1;
          spscData[dataOffset + 15] = uId || 0;
          Atomics.add(spscHeader, 3, 1);
          Atomics.store(spscHeader, 0, head + 1);
          return true;
        }

        if (queueMode === "ATOMIC" && atomicHeader && atomicData) {
          var aHead = Atomics.load(atomicHeader, 0);
          var aTail = Atomics.load(atomicHeader, 1);
          if (aHead - aTail >= atomicCapacity) {
            Atomics.add(atomicHeader, 4, 1);
            Atomics.add(atomicHeader, 1, 1);
          }
          var aIndex = aHead % atomicCapacity;
          var aOffset = aIndex * atomicStride;
          atomicData[aOffset + 0] = ts;
          atomicData[aOffset + 1] = symId;
          atomicData[aOffset + 2] = p;
          atomicData[aOffset + 3] = pc;
          atomicData[aOffset + 4] = pcp;
          atomicData[aOffset + 5] = h;
          atomicData[aOffset + 6] = l;
          atomicData[aOffset + 7] = v;
          atomicData[aOffset + 8] = q;
          atomicData[aOffset + 9] = bp || 0;
          atomicData[aOffset + 10] = bq || 0;
          atomicData[aOffset + 11] = ap || 0;
          atomicData[aOffset + 12] = aq || 0;
          atomicData[aOffset + 13] = spBps || 0;
          atomicData[aOffset + 14] = flags || 1;
          atomicData[aOffset + 15] = uId || 0;
          Atomics.add(atomicHeader, 5, 1);
          Atomics.store(atomicHeader, 0, aHead + 1);
          if (typeof Atomics.notify === "function") {
            try { Atomics.notify(atomicHeader, 0, 1); } catch(e) {}
          }
          return true;
        }
        return false;
      }

      function handleRawMessage(raw) {
        if (!raw) return;
        try {
          var payload = JSON.parse(raw);
          var stream = payload.stream || "";
          var data = payload.data || payload;

          if (data && data.bids && data.asks) {
            var depthSym = String(data.s || (stream ? stream.split("@")[0] : "")).toUpperCase();
            var depthTs = parseFloat(data.E) || Date.now();
            if (peerPort) {
              try {
                peerPort.postMessage({
                  type: "PEER_L2_UPDATE",
                  symbol: depthSym,
                  bids: data.bids,
                  asks: data.asks,
                  timestamp: depthTs
                });
              } catch(e) {}
            }
            return;
          }

          if (stream.indexOf("@bookTicker") !== -1 || (data && data.b && data.a && !data.c)) {
            var sym = String(data.s).toUpperCase();
            var bp = parseFloat(data.b) || 0;
            var bq = parseFloat(data.B) || 0;
            var ap = parseFloat(data.a) || 0;
            var aq = parseFloat(data.A) || 0;
            var uId = parseFloat(data.u) || 0;
            var mid = (bp > 0 && ap > 0) ? (bp + ap) / 2 : (bp || ap);
            var spreadBps = mid > 0 ? ((ap - bp) / mid) * 10000 : 0;
            var ts = Date.now();

            var prev = pendingJsonBatch[sym] || {};
            var p = mid;
            var pc = prev.priceChange || 0;
            var pcp = prev.priceChangePercent || 0;
            var h = Math.max(prev.high || p, p);
            var l = prev.low ? Math.min(prev.low, p) : p;
            var v = prev.volume || 0;
            var q = prev.quoteVolume || 0;

            var wrote = writeToAtomicQueue(sym, p, pc, pcp, h, l, v, q, bp, bq, ap, aq, spreadBps, 1, uId, ts);

            if (!wrote && !sharedBuffer) {
              if (transferCount < TRANSFER_BATCH_SIZE) {
                var off = transferCount * 16;
                var symId = getSymbolId(sym);
                transferFloatArray[off + 0] = ts;
                transferFloatArray[off + 1] = symId;
                transferFloatArray[off + 2] = p;
                transferFloatArray[off + 3] = pc;
                transferFloatArray[off + 4] = pcp;
                transferFloatArray[off + 5] = h;
                transferFloatArray[off + 6] = l;
                transferFloatArray[off + 7] = v;
                transferFloatArray[off + 8] = q;
                transferFloatArray[off + 9] = bp;
                transferFloatArray[off + 10] = bq;
                transferFloatArray[off + 11] = ap;
                transferFloatArray[off + 12] = aq;
                transferFloatArray[off + 13] = spreadBps;
                transferFloatArray[off + 14] = 1;
                transferFloatArray[off + 15] = uId;
                transferCount++;
              }
              pendingJsonBatch[sym] = {
                symbol: sym,
                price: p,
                priceChange: pc,
                priceChangePercent: pcp,
                high: h,
                low: l,
                volume: v,
                quoteVolume: q,
                bidPrice: bp,
                bidQty: bq,
                askPrice: ap,
                askQty: aq,
                spreadBps: spreadBps,
                midPrice: mid,
                timestamp: ts
              };
              scheduleBatchFlush();
            }
          } else if (data && data.s && data.c) {
            var sym = String(data.s).toUpperCase();
            var p = parseFloat(data.c) || 0;
            var pc = parseFloat(data.p) || 0;
            var pcp = parseFloat(data.P) || 0;
            var h = parseFloat(data.h || data.c) || p;
            var l = parseFloat(data.l || data.c) || p;
            var v = parseFloat(data.v) || 0;
            var q = parseFloat(data.q) || 0;
            var ts = parseFloat(data.E) || Date.now();

            var prev = pendingJsonBatch[sym] || {};
            var bp = prev.bidPrice || p;
            var bq = prev.bidQty || 0;
            var ap = prev.askPrice || p;
            var aq = prev.askQty || 0;
            var spreadBps = prev.spreadBps || 0;
            var mid = (bp > 0 && ap > 0) ? (bp + ap) / 2 : p;

            var wrote = writeToAtomicQueue(sym, p, pc, pcp, h, l, v, q, bp, bq, ap, aq, spreadBps, 2, 0, ts);

            if (peerPort) {
              try {
                peerPort.postMessage({
                  type: "PEER_TICK",
                  ticker: {
                    symbol: sym,
                    price: p,
                    priceChange: pc,
                    priceChangePercent: pcp,
                    high: h,
                    low: l,
                    volume: v,
                    quoteVolume: q,
                    bidPrice: bp,
                    askPrice: ap,
                    spreadBps: spreadBps,
                    midPrice: mid,
                    timestamp: ts
                  }
                });
              } catch(e) {}
            }

            if (!wrote && !sharedBuffer) {
              if (transferCount < TRANSFER_BATCH_SIZE) {
                var off = transferCount * 16;
                var symId = getSymbolId(sym);
                transferFloatArray[off + 0] = ts;
                transferFloatArray[off + 1] = symId;
                transferFloatArray[off + 2] = p;
                transferFloatArray[off + 3] = pc;
                transferFloatArray[off + 4] = pcp;
                transferFloatArray[off + 5] = h;
                transferFloatArray[off + 6] = l;
                transferFloatArray[off + 7] = v;
                transferFloatArray[off + 8] = q;
                transferFloatArray[off + 9] = bp;
                transferFloatArray[off + 10] = bq;
                transferFloatArray[off + 11] = ap;
                transferFloatArray[off + 12] = aq;
                transferFloatArray[off + 13] = spreadBps;
                transferFloatArray[off + 14] = 2;
                transferFloatArray[off + 15] = 0;
                transferCount++;
              }
              pendingJsonBatch[sym] = {
                symbol: sym,
                price: p,
                priceChange: pc,
                priceChangePercent: pcp,
                high: h,
                low: l,
                volume: v,
                quoteVolume: q,
                bidPrice: bp,
                askPrice: ap,
                spreadBps: spreadBps,
                midPrice: mid,
                timestamp: ts
              };
              scheduleBatchFlush();
            }
          } else if (payload.code === -1003 || isRateLimit(payload.code, payload.msg)) {
            self.postMessage({
              type: "ERROR",
              error: createError(payload.msg || "Rate limit reached", "ALL", 429)
            });
          }
        } catch(e) {}
      }

      function connect() {
        if (subscribedSymbols.length === 0) return;
        if (ws) {
          try { ws.close(); } catch(e) {}
          ws = null;
        }

        var streams = [];
        for (var i = 0; i < subscribedSymbols.length; i++) {
          var s = subscribedSymbols[i].toLowerCase();
          streams.push(s + "@bookTicker");
          streams.push(s + "@ticker");
        }
        var url = "wss://stream.binance.com:9443/stream?streams=" + streams.join("/");

        try {
          ws = new WebSocket(url);
          ws.onopen = function() {
            reconnectAttempts = 0;
            self.postMessage({ type: "CONNECTED", symbols: subscribedSymbols });
          };
          ws.onmessage = function(evt) {
            handleRawMessage(evt.data);
          };
          ws.onerror = function(evt) {
            var isRate = isRateLimit(undefined, evt ? evt.message : "");
            self.postMessage({
              type: "ERROR",
              error: createError(evt && evt.message ? evt.message : "WebSocket transport error in worker", subscribedSymbols[0] || "ALL", isRate ? 429 : undefined)
            });
          };
          ws.onclose = function(evt) {
            var isRate = isRateLimit(evt.code, evt.reason);
            if (isRate) {
              self.postMessage({
                type: "ERROR",
                error: createError(evt.reason || "Rate limit triggered (code " + evt.code + ")", subscribedSymbols[0] || "ALL", 429)
              });
            }
            self.postMessage({ type: "DISCONNECTED", reason: evt.reason });
            reconnectAttempts++;
            var delay = Math.min(30000, 1000 * Math.pow(1.5, reconnectAttempts) + Math.random() * 500);
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(function() {
              if (subscribedSymbols.length > 0) connect();
            }, delay);
          };
        } catch(err) {
          self.postMessage({
            type: "ERROR",
            error: createError(err && err.message ? err.message : "Failed to open WebSocket in worker", subscribedSymbols[0] || "ALL", undefined)
          });
        }
      }

      self.onmessage = function(evt) {
        var msg = evt.data;
        if (!msg) return;

        if (msg.type === "INIT_SHARED_BUFFER") {
          if (msg.buffer) {
            sharedBuffer = msg.buffer;
            queueMode = msg.queueType || "SPSC";
            if (queueMode === "SPSC") {
              spscHeader = new Int32Array(sharedBuffer, 0, 48);
              spscCapacity = spscHeader[32] || 2048;
              spscMask = spscHeader[33] || (spscCapacity - 1);
              spscStride = spscHeader[34] || 16;
              spscData = new Float64Array(sharedBuffer, 192, spscCapacity * spscStride);
            } else {
              atomicHeader = new Int32Array(sharedBuffer, 0, 16);
              atomicCapacity = atomicHeader[2] || 2048;
              atomicStride = atomicHeader[3] || 16;
              atomicData = new Float64Array(sharedBuffer, 64, atomicCapacity * atomicStride);
            }
          }
        } else if (msg.type === "SUBSCRIBE") {
          subscribedSymbols = (msg.symbols || []).map(function(s) { return String(s).toUpperCase(); });
          if (msg.symbolMap) {
            symbolMap = Object.assign({}, msg.symbolMap);
            var maxVal = 0;
            for (var k in symbolMap) {
              if (symbolMap[k] > maxVal) maxVal = symbolMap[k];
            }
            nextSymbolId = maxVal + 1;
          } else {
            for (var i = 0; i < subscribedSymbols.length; i++) {
              getSymbolId(subscribedSymbols[i]);
            }
          }
          connect();
        } else if (msg.type === "DISCONNECT") {
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
          if (jsonFlushTimer) { clearTimeout(jsonFlushTimer); jsonFlushTimer = null; }
          if (ws) {
            try { ws.close(); } catch(e) {}
            ws = null;
          }
          subscribedSymbols = [];
          self.postMessage({ type: "DISCONNECTED", reason: "Explicit disconnect requested" });
        } else if (msg.type === "CONNECT_PEER_PORT") {
          if (msg.port) {
            peerPort = msg.port;
            if (typeof peerPort.start === "function") {
              peerPort.start();
            }
            self.postMessage({ type: "PEER_PORT_CONNECTED" });
          }
        } else if (msg.type === "DISPATCH_L2_UPDATE") {
          if (peerPort) {
            try {
              peerPort.postMessage({
                type: "PEER_L2_UPDATE",
                symbol: msg.symbol,
                bids: msg.bids,
                asks: msg.asks,
                timestamp: msg.timestamp || Date.now()
              });
            } catch(e) {}
          }
        } else if (msg.type === "PING") {
          self.postMessage({ type: "PONG", timestamp: Date.now() });
        }
      };
    `;
    const blob = new Blob([code], { type: "application/javascript" });
    return URL.createObjectURL(blob);
  }

  /**
   * Inicializa o worker em segundo plano.
   */
