(() => {
  const params = new URLSearchParams(location.search);
  const orderId = params.get('order') || '';
  const requestedStatus = params.get('status') || '';
  const title = document.querySelector('#title');
  const message = document.querySelector('#message');
  const label = document.querySelector('#status-label');
  const detail = document.querySelector('#detail');
  const orderRef = document.querySelector('#order-ref');
  const cartKey = 'qtez-cart-v6';
  const checkoutKey = 'qtez-checkout-request-v1';

  const display = (heading, status, copy, extra = '') => {
    title.textContent = heading;
    label.textContent = status.toUpperCase().replaceAll('_', ' ');
    message.textContent = copy;
    detail.textContent = extra;
  };

  if (orderId) orderRef.textContent = `ORDER ${orderId}`;
  if (!orderId) {
    display('Payment status unavailable', 'Missing order reference', 'We could not find an order reference in the return URL.', 'Return to the store or contact support if you completed a payment.');
    return;
  }

  if (requestedStatus === 'cancelled') {
    display('Checkout cancelled', 'Awaiting provider update', 'The checkout was closed. The order will only change if NoHoldPay sends a valid payment status update.', 'If you sent cryptocurrency, do not send it again. Contact support with your order reference.');
  }

  const statusCopy = {
    pending: ['Waiting for payment', 'PENDING', 'The invoice has been created. No payment has been confirmed yet.'],
    awaiting_payment: ['Waiting for your transfer', 'AWAITING PAYMENT', 'NoHoldPay is waiting for the cryptocurrency transfer.'],
    payment_detected: ['Payment detected', 'PAYMENT DETECTED', 'Your transaction has been seen on-chain. It is not final yet.'],
    confirming: ['Confirming transaction', 'CONFIRMING', 'The blockchain is confirming your transaction. Please do not send a second payment.'],
    underpaid: ['Payment received — amount short', 'UNDERPAID', 'NoHoldPay reports that the received amount is below the invoice total. Contact support before sending any additional funds.'],
    paid: ['Payment confirmed', 'PAID', 'NoHoldPay has confirmed the payment and the server has independently verified the order, amount and currency.'],
    expired: ['Payment window expired', 'EXPIRED', 'The invoice window has expired. If you sent funds, contact support before trying again.'],
    expired_underpaid: ['Payment incomplete', 'EXPIRED UNDERPAID', 'The invoice expired with a short payment. Contact support to resolve it.'],
    expired_reorged: ['Payment needs review', 'CHAIN REORGANISATION', 'NoHoldPay reported a chain reorganisation. Contact support before taking further action.'],
    reorg_review: ['Payment needs review', 'CHAIN REORGANISATION', 'A chain reorganisation was reported after confirmation. The order has been flagged for manual review.'],
    cancelled: ['Payment cancelled', 'CANCELLED', 'The payment was cancelled before funds were detected.'],
    failed: ['Payment failed', 'FAILED', 'NoHoldPay reports that the payment could not be settled. Contact support if you need help.'],
    refunded: ['Payment refunded', 'REFUNDED', 'NoHoldPay reports that this payment has been marked as refunded.'],
    refund_requested: ['Refund requested', 'REFUND REQUESTED', 'A refund request was recorded. Contact support for the next step.'],
    manual_review: ['Payment under review', 'MANUAL REVIEW', 'The provider response did not match the stored order details. The order has not been marked as paid. Contact support.'],
    creation_failed: ['Payment could not be started', 'CHECKOUT ERROR', 'NoHoldPay did not create an invoice. Return to the store and try again.'],
    creation_unknown: ['Payment status needs checking', 'CHECKOUT REVIEW', 'The payment provider did not return a definitive response. Do not retry immediately; contact support so we can check for an existing invoice.'],
  };

  let attempts = 0;
  const maxAttempts = 120; // 10 minutes at 5-second intervals.
  let timer;
  const poll = async () => {
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, { cache: 'no-store' });
      if (response.ok) {
        const order = await response.json();
        const copy = statusCopy[order.status];
        if (copy) {
          display(copy[0], copy[1], copy[2], order.review_required ? 'This order needs manual review. Do not make another payment.' : '');
        }
        if (order.status === 'paid') {
          try { localStorage.removeItem(cartKey); sessionStorage.removeItem(checkoutKey); } catch {}
          return;
        }
        if (['refunded', 'cancelled', 'failed', 'expired', 'expired_underpaid', 'expired_reorged', 'reorg_review', 'manual_review', 'creation_failed', 'creation_unknown'].includes(order.status)) return;
      } else if (response.status === 404) {
        display('Order not found', 'ORDER NOT FOUND', 'We could not find this order in the store database.', 'Contact support and provide the order reference shown above.');
        return;
      }
    } catch {
      detail.textContent = 'The store cannot currently reach its order service. This page will retry automatically.';
    }

    attempts += 1;
    if (attempts < maxAttempts) timer = setTimeout(poll, 5000);
    else detail.textContent = 'The payment is still being checked. You can safely close this page; the order will update when NoHoldPay confirms it. Keep your order reference for support.';
  };

  poll();
  window.addEventListener('pagehide', () => clearTimeout(timer), { once: true });
})();
