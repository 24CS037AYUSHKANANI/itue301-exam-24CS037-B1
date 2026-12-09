function BookingStepper({ steps = [], currentIndex = 0 }) {
  return (
    <nav aria-label="Booking Progress" className="booking-progress-nav" data-testid="booking-stepper">
      <ol className="booking-progress-list">
        {steps.map((stepObj, idx) => {
          const isDone = idx < currentIndex;
          const isCurrent = idx === currentIndex;
          return (
            <li
              key={stepObj.key || idx}
              className={`booking-progress-item${isDone ? ' done' : ''}${isCurrent ? ' active' : ''}`}
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span className="booking-progress-node" aria-hidden="true">
                {isDone ? '✓' : idx + 1}
              </span>
              <span className="booking-progress-label">{stepObj.label}</span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export default BookingStepper;
