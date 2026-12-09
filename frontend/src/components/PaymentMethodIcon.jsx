function PaymentMethodIcon({ method, size = 22, className = '' }) {
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.85',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    className,
  };

  if (method === 'upi') {
    return (
      <svg {...shared}>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <line x1="10" y1="18.5" x2="14" y2="18.5" />
        <polyline points="10.5 8.5 13.5 11.5 10.5 14.5" />
      </svg>
    );
  }

  if (method === 'debit_card') {
    return (
      <svg {...shared}>
        <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
        <line x1="2.5" y1="9.5" x2="21.5" y2="9.5" />
        <line x1="6" y1="14.5" x2="10.5" y2="14.5" />
        <circle cx="16.5" cy="14.5" r="1.4" />
      </svg>
    );
  }

  if (method === 'credit_card') {
    return (
      <svg {...shared}>
        <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
        <line x1="2.5" y1="9.5" x2="21.5" y2="9.5" />
        <rect x="6" y="13" width="4" height="2.4" rx="0.5" />
        <line x1="13" y1="14.5" x2="18" y2="14.5" />
      </svg>
    );
  }

  if (method === 'net_banking') {
    return (
      <svg {...shared}>
        <polygon points="12 3 3 8 21 8 12 3" />
        <line x1="5.5" y1="10" x2="5.5" y2="17.5" />
        <line x1="10" y1="10" x2="10" y2="17.5" />
        <line x1="14" y1="10" x2="14" y2="17.5" />
        <line x1="18.5" y1="10" x2="18.5" y2="17.5" />
        <line x1="3" y1="20" x2="21" y2="20" />
      </svg>
    );
  }

  if (method === 'cod') {
    return (
      <svg {...shared}>
        <rect x="2.5" y="6" width="19" height="12" rx="2" />
        <circle cx="12" cy="12" r="2.75" />
        <path d="M6 9.5v5" />
        <path d="M18 9.5v5" />
      </svg>
    );
  }

  return (
    <svg {...shared}>
      <rect x="4" y="11" width="16" height="9.5" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  );
}

export default PaymentMethodIcon;
