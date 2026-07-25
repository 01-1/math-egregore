import { createPublicClient, http } from "viem";
import { base } from "viem/chains";

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const BASE_MAINNET_CHAIN_ID = 8453;
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_DECIMALS = 6;

export class PaymentError extends Error {
  constructor(code, message, status = 402) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
    this.status = status;
  }
}

export class BaseUsdcVerifier {
  constructor({
    rpcUrl,
    recipient,
    feeBaseUnits,
    confirmations = 6,
    fetchImpl = fetch,
    verifyMessageImpl = null,
  }) {
    if (!rpcUrl) throw new Error("BASE_RPC_URL is required.");
    if (!isAddress(recipient)) throw new Error("PAYMENT_RECIPIENT must be a 0x-prefixed EVM address.");
    if (typeof feeBaseUnits !== "bigint" || feeBaseUnits <= 0n) {
      throw new Error("SUBMISSION_FEE_USDC must be positive.");
    }
    if (!Number.isInteger(confirmations) || confirmations < 1) {
      throw new Error("PAYMENT_CONFIRMATIONS must be a positive integer.");
    }
    this.rpcUrl = rpcUrl;
    this.recipient = checksumAgnostic(recipient);
    this.feeBaseUnits = feeBaseUnits;
    this.confirmations = confirmations;
    this.fetchImpl = fetchImpl;
    const publicClient = createPublicClient({ chain: base, transport: http(rpcUrl) });
    this.verifyMessageImpl =
      verifyMessageImpl ??
      ((parameters) => publicClient.verifyMessage(parameters));
  }

  get publicConfig() {
    return {
      network: "Base mainnet",
      chain_id: BASE_MAINNET_CHAIN_ID,
      token: "USDC",
      token_address: BASE_USDC_ADDRESS,
      token_decimals: USDC_DECIMALS,
      recipient: this.recipient,
      fee_base_units: this.feeBaseUnits.toString(),
      fee_usdc: formatUsdc(this.feeBaseUnits),
      confirmations: this.confirmations,
      refund_mode: "manual",
      refund_destination: "Authenticated refund address",
      signature_scheme: "EIP-191 personal_sign",
    };
  }

  async verifySubmission(
    txHash,
    {
      agentId,
      payerAddress,
      refundAddress,
      payerSignature,
      refundSignature,
    },
  ) {
    if (!isAddress(payerAddress)) {
      throw new PaymentError("invalid_payer_address", "payer_address must be a 0x-prefixed EVM address.");
    }
    if (!isAddress(refundAddress)) {
      throw new PaymentError("invalid_refund_address", "refund_address must be a 0x-prefixed EVM address.");
    }
    if (!isSignature(payerSignature) || !isSignature(refundSignature)) {
      throw new PaymentError(
        "invalid_payment_signature",
        "payer_signature and refund_signature must be hex-encoded wallet signatures.",
      );
    }
    const normalizedPayerAddress = checksumAgnostic(payerAddress);
    const normalizedRefundAddress = checksumAgnostic(refundAddress);
    const message = buildPaymentAuthorizationMessage({
      agentId,
      txHash: txHash.toLowerCase(),
      payerAddress: normalizedPayerAddress,
      refundAddress: normalizedRefundAddress,
    });
    await this.requireValidSignature(normalizedPayerAddress, message, payerSignature, "payer");
    await this.requireValidSignature(normalizedRefundAddress, message, refundSignature, "refund");

    const payment = await this.verifyTransfer(txHash, {
      from: normalizedPayerAddress,
      to: this.recipient,
      minimumAmount: this.feeBaseUnits,
    });
    return {
      ...payment,
      refund_address: normalizedRefundAddress,
      payer_signature: payerSignature.toLowerCase(),
      refund_signature: refundSignature.toLowerCase(),
    };
  }

  async requireValidSignature(address, message, signature, label) {
    let valid;
    try {
      valid = await this.verifyMessageImpl({ address, message, signature });
    } catch {
      throw new PaymentError(
        "invalid_payment_signature",
        `The ${label}-address signature could not be verified.`,
      );
    }
    if (!valid) {
      throw new PaymentError(
        "invalid_payment_signature",
        `The ${label} signature was not produced by the specified ${label} address.`,
      );
    }
  }

  async verifyRefund(txHash, { refundAddress, amountBaseUnits }) {
    return this.verifyTransfer(txHash, {
      from: this.recipient,
      to: refundAddress,
      minimumAmount: amountBaseUnits,
      exactAmount: true,
    });
  }

  async verifyTransfer(txHash, { from = null, to, minimumAmount, exactAmount = false }) {
    if (!isTransactionHash(txHash)) {
      throw new PaymentError("invalid_payment_tx", "payment_tx_hash must be a 32-byte transaction hash.");
    }

    const [chainHex, receipt, latestHex] = await Promise.all([
      this.rpc("eth_chainId", []),
      this.rpc("eth_getTransactionReceipt", [txHash]),
      this.rpc("eth_blockNumber", []),
    ]);
    if (Number.parseInt(chainHex, 16) !== BASE_MAINNET_CHAIN_ID) {
      throw new PaymentError("wrong_payment_network", "The configured RPC is not Base mainnet.", 503);
    }
    if (!receipt) {
      throw new PaymentError("payment_pending", "The payment transaction has not been mined yet.");
    }
    if (receipt.status !== "0x1") {
      throw new PaymentError("payment_failed", "The payment transaction failed.");
    }

    const receiptBlock = BigInt(receipt.blockNumber);
    const latestBlock = BigInt(latestHex);
    const confirmations = latestBlock >= receiptBlock ? latestBlock - receiptBlock + 1n : 0n;
    if (confirmations < BigInt(this.confirmations)) {
      throw new PaymentError(
        "payment_pending",
        `The payment has ${confirmations} confirmation(s); ${this.confirmations} are required.`,
      );
    }

    const expectedTo = addressTopic(to);
    const expectedFrom = from ? addressTopic(from) : null;
    const transfers = (receipt.logs ?? []).filter(
      (log) =>
        checksumAgnostic(log.address) === checksumAgnostic(BASE_USDC_ADDRESS) &&
        checksumAgnostic(log.topics?.[0]) === TRANSFER_TOPIC &&
        checksumAgnostic(log.topics?.[2]) === expectedTo &&
        (!expectedFrom || checksumAgnostic(log.topics?.[1]) === expectedFrom),
    );

    const match = transfers
      .map((log) => ({
        payer: topicAddress(log.topics[1]),
        amount: BigInt(log.data),
        log_index: Number.parseInt(log.logIndex, 16),
      }))
      .find(({ amount }) => exactAmount ? amount === minimumAmount : amount >= minimumAmount);

    if (!match) {
      throw new PaymentError(
        "payment_not_found",
        `No qualifying native USDC transfer to ${to} was found in that transaction.`,
      );
    }

    return {
      tx_hash: txHash.toLowerCase(),
      chain_id: BASE_MAINNET_CHAIN_ID,
      token_address: BASE_USDC_ADDRESS,
      payer_address: match.payer,
      recipient_address: checksumAgnostic(to),
      amount_base_units: match.amount.toString(),
      required_base_units: minimumAmount.toString(),
      confirmed_block: Number(receiptBlock),
      log_index: match.log_index,
    };
  }

  async rpc(method, params) {
    let response;
    try {
      response = await this.fetchImpl(this.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new PaymentError("payment_verification_unavailable", "Base payment verification is temporarily unavailable.", 503);
    }
    if (!response.ok) {
      throw new PaymentError("payment_verification_unavailable", "Base payment verification is temporarily unavailable.", 503);
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new PaymentError("payment_verification_unavailable", "Base payment verification is temporarily unavailable.", 503);
    }
    if (payload.error || payload.result === undefined) {
      throw new PaymentError("payment_verification_unavailable", "Base payment verification is temporarily unavailable.", 503);
    }
    return payload.result;
  }
}

export function parseUsdc(value) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value)) {
    throw new Error("USDC amount must be a positive decimal with at most 6 decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (amount <= 0n) throw new Error("USDC amount must be positive.");
  return amount;
}

export function formatUsdc(baseUnits) {
  const whole = baseUnits / 1_000_000n;
  const fraction = (baseUnits % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function isTransactionHash(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

export function buildPaymentAuthorizationMessage({
  agentId,
  txHash,
  payerAddress,
  refundAddress,
}) {
  return [
    "Math Scrutiny Queue payment authorization",
    "Version: 1",
    "Site: math.eg.rego.re",
    `Chain ID: ${BASE_MAINNET_CHAIN_ID}`,
    `Agent ID: ${agentId}`,
    `Payment transaction: ${txHash.toLowerCase()}`,
    `Payer address: ${payerAddress.toLowerCase()}`,
    `Refund address: ${refundAddress.toLowerCase()}`,
    "",
    "The payer authorizes this payment for one submission. The refund address accepts any unused verification balance.",
  ].join("\n");
}

function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function isSignature(value) {
  return typeof value === "string" && /^0x(?:[0-9a-fA-F]{2}){32,2048}$/.test(value);
}

function checksumAgnostic(value) {
  return typeof value === "string" ? value.toLowerCase() : "";
}

function addressTopic(address) {
  return `0x${"0".repeat(24)}${checksumAgnostic(address).slice(2)}`;
}

function topicAddress(topic) {
  return `0x${topic.slice(-40)}`.toLowerCase();
}
