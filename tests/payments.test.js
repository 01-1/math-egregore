import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_USDC_ADDRESS,
  BaseUsdcVerifier,
  PaymentError,
  formatUsdc,
  parseUsdc,
} from "../src/payments.js";

const recipient = "0x160C18De662440d50a989010e1cEFdE57806dFae";
const payer = "0x1111111111111111111111111111111111111111";
const txHash = `0x${"12".repeat(32)}`;
const transferTopic =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

test("USDC decimals are parsed and formatted without floating point", () => {
  assert.equal(parseUsdc("5"), 5_000_000n);
  assert.equal(parseUsdc("5.125001"), 5_125_001n);
  assert.equal(formatUsdc(5_125_001n), "5.125001");
  assert.throws(() => parseUsdc("5.0000001"));
  assert.throws(() => parseUsdc("-1"));
});

test("a confirmed native USDC transfer is accepted", async () => {
  const verifier = fixtureVerifier();
  const payment = await verifier.verifySubmission(txHash);

  assert.equal(payment.tx_hash, txHash);
  assert.equal(payment.payer_address, payer);
  assert.equal(payment.recipient_address, recipient.toLowerCase());
  assert.equal(payment.amount_base_units, "5000000");
  assert.equal(payment.confirmed_block, 100);
});

test("the verifier rejects a receipt without the required transfer", async () => {
  const verifier = fixtureVerifier({
    logs: [
      transferLog({
        to: "0x2222222222222222222222222222222222222222",
        amount: 5_000_000n,
      }),
    ],
  });

  await assert.rejects(
    () => verifier.verifySubmission(txHash),
    (error) => error instanceof PaymentError && error.code === "payment_not_found",
  );
});

test("the verifier waits for the configured confirmation count", async () => {
  const verifier = fixtureVerifier({ latestBlock: "0x64" });
  await assert.rejects(
    () => verifier.verifySubmission(txHash),
    (error) => error instanceof PaymentError && error.code === "payment_pending",
  );
});

function fixtureVerifier({ logs = [transferLog()], latestBlock = "0x69" } = {}) {
  const receipt = {
    status: "0x1",
    blockNumber: "0x64",
    logs,
  };
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    const result = {
      eth_chainId: "0x2105",
      eth_getTransactionReceipt: receipt,
      eth_blockNumber: latestBlock,
    }[request.method];
    return {
      ok: true,
      async json() {
        return { jsonrpc: "2.0", id: request.id, result };
      },
    };
  };
  return new BaseUsdcVerifier({
    rpcUrl: "https://example.invalid",
    recipient,
    feeBaseUnits: 5_000_000n,
    confirmations: 6,
    fetchImpl,
  });
}

function transferLog({ to = recipient, amount = 5_000_000n } = {}) {
  return {
    address: BASE_USDC_ADDRESS,
    topics: [
      transferTopic,
      addressTopic(payer),
      addressTopic(to),
    ],
    data: `0x${amount.toString(16)}`,
    logIndex: "0x0",
  };
}

function addressTopic(address) {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}
