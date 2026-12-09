"""
SwiftParcel V2 — Phase 16 Browser E2E, Checkout UX, Assignment Feedback & Responsive Suite
Tests live http://localhost:5173 + http://127.0.0.1:5000 + MongoDB Atlas with isolated `p16_` users.
Captures all 12 Phase 16 screenshots cleanly into Documentation/Screenshots/Phase_16/.
"""
import json
import os
import subprocess
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

FRONTEND_URL = "http://localhost:5173"
SHOT_DIR = Path("Documentation/Screenshots/Phase_16")
SHOT_DIR.mkdir(parents=True, exist_ok=True)
WIDTHS = (1440, 1024, 768, 390, 320)


def run_node_db(script_js, args_obj=None):
    env = dict(os.environ)
    env["P16_ARGS"] = json.dumps(args_obj or {})
    wrapper = f"""
    const path = require('path');
    const {{ createRequire }} = require('module');
    const br = createRequire(path.resolve('backend/package.json'));
    br('dotenv').config({{ path: path.resolve('backend/.env') }});
    const mongoose = br('mongoose');
    const args = JSON.parse(process.env.P16_ARGS || '{{}}');
    (async () => {{
      await mongoose.connect(process.env.MONGO_URI, {{ dbName: 'swiftparcel' }});
      const db = mongoose.connection.db;
      {script_js}
      await mongoose.disconnect();
    }})().catch(e => {{ console.error(e); process.exit(1); }});
    """
    res = subprocess.run(["node", "-e", wrapper], capture_output=True, text=True, env=env, check=True)
    lines = [ln.strip() for ln in res.stdout.splitlines() if ln.strip()]
    return json.loads(lines[-1]) if lines else {}


def assert_no_overflow(page, label):
    orig = page.viewport_size
    for w in WIDTHS:
        page.set_viewport_size({"width": w, "height": 900})
        page.wait_for_timeout(120)
        diff = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert diff <= 2, f"Horizontal overflow on {label} at {w}px: diff={diff}"
    if orig:
        page.set_viewport_size(orig)


def fill_wizard_to_step5(page, cust_email):
    page.goto(f"{FRONTEND_URL}/book", wait_until="networkidle")
    page.wait_for_selector('[data-testid="booking-step-1"]', timeout=12000)

    # Select first operational hub option
    hub_options = page.locator("#originHub option").all()
    chosen_hub = ""
    for opt in hub_options:
        v = opt.get_attribute("value") or ""
        if v:
            chosen_hub = v
            break
    assert chosen_hub, "No operational hub found"
    page.select_option("#originHub", chosen_hub)

    page.fill("#senderName", "P16 UI Customer")
    page.fill("#senderPhone", "9876501611")
    page.fill("#senderEmail", cust_email)
    page.fill("#senderLine1", "101 Ashram Road")
    page.fill("#senderCity", "Ahmedabad")
    page.fill("#senderState", "Gujarat")
    page.fill("#senderPincode", "380009")
    page.click('button:has-text("Next"), button:has-text("આગળ"), button:has-text("आगे")')

    # Step 2: Receiver
    page.wait_for_selector('[data-testid="booking-step-2"]', timeout=8000)
    page.fill("#receiverName", "P16 UI Receiver")
    page.fill("#receiverPhone", "9876501699")
    page.fill("#receiverEmail", "receiver.p16@mocktest.local")
    page.fill("#receiverLine1", "22 Athwa Lines")
    page.fill("#receiverCity", "Surat")
    page.fill("#receiverState", "Gujarat")
    page.fill("#receiverPincode", "395001")
    page.click('button:has-text("Next")')

    # Step 3: Parcel Details
    page.wait_for_selector('[data-testid="booking-step-3"]', timeout=8000)
    page.fill("#weightKg", "3")
    page.fill("#lengthCm", "25")
    page.fill("#widthCm", "20")
    page.fill("#heightCm", "15")
    page.click('button:has-text("Next")')

    # Step 4: Service Tier -> Step 5 Review & Payment
    page.wait_for_selector('[data-testid="booking-step-4"]', timeout=12000)
    page.click('button:has-text("Next")')
    page.wait_for_selector('[data-testid="booking-step-5"]', timeout=10000)


def main():
    baseline = run_node_db("""
      console.log(JSON.stringify({
        customers: await db.collection('Customer').countDocuments({}),
        parcels: await db.collection('Parcel').countDocuments({}),
        payments: await db.collection('PaymentTransaction').countDocuments({}),
      }));
    """)
    print("[Baseline Atlas Counts]", baseline)

    stamp = int(time.time() * 1000)
    pwd = f"P16Ui!{stamp % 10000}"
    cust_email = f"p16_ui_cust_{stamp}@mocktest.local"
    agent_email = f"p16_ui_agent_{stamp}@mocktest.local"
    exec_email = f"p16_ui_exec_{stamp}@mocktest.local"

    temp_user_ids = []
    created_tracking_ids = []
    runtime_errors = []

    try:
        prov = run_node_db("""
          const bcrypt = br('bcrypt');
          const hash = await bcrypt.hash(args.pwd, 10);
          const hub = await db.collection('Hub').findOne({ isOperational: true });
          const ins = await db.collection('Customer').insertMany([
            { name: 'P16 UI Customer', email: args.custEmail, password: hash, phone: '9876501611', role: 'customer', approvalStatus: 'approved', isActive: true, tokenVersion: 0 },
            { name: 'P16 UI Agent', email: args.agentEmail, password: hash, phone: '9876501612', role: 'agent', approvalStatus: 'approved', isActive: true, tokenVersion: 0 },
            { name: 'P16 UI Exec', email: args.execEmail, password: hash, phone: '9876501613', role: 'delivery', approvalStatus: 'approved', availabilityStatus: 'available', isActive: true, tokenVersion: 0, deliveryProfile: { city: hub?.city || 'Ahmedabad', address: '9 Navrangpura', pincode: '380009', vehicleType: 'van', vehicleNumber: 'GJ01P16UI', operationalArea: hub?.city || 'Ahmedabad' } },
          ]);
          console.log(JSON.stringify({ ids: Object.values(ins.insertedIds).map(String) }));
        """, {"pwd": pwd, "custEmail": cust_email, "agentEmail": agent_email, "execEmail": exec_email})
        temp_user_ids.extend(prov["ids"])

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, channel="chrome")

            def track_errors(page, tag):
                page.on("pageerror", lambda err: runtime_errors.append(f"{tag} pageerror: {err}"))
                page.on("console", lambda msg: runtime_errors.append(f"{tag} console.error: {msg.text}") if msg.type == "error" else None)

            ctx_cust = browser.new_context(viewport={"width": 1440, "height": 900})
            ctx_agent = browser.new_context(viewport={"width": 1440, "height": 900})
            pc = ctx_cust.new_page()
            pa = ctx_agent.new_page()
            track_errors(pc, "cust")
            track_errors(pa, "agent")

            # Login Customer & Agent
            pc.goto(f"{FRONTEND_URL}/customer/login", wait_until="networkidle")
            pc.fill('input[type="email"]', cust_email)
            pc.fill('input[type="password"]', pwd)
            pc.click('button[type="submit"]')
            pc.wait_for_url("**/customer/dashboard", timeout=15000)

            pa.goto(f"{FRONTEND_URL}/agent/login", wait_until="networkidle")
            pa.fill('input[type="email"]', agent_email)
            pa.fill('input[type="password"]', pwd)
            pa.click('button[type="submit"]')
            pa.wait_for_url("**/agent/dashboard", timeout=15000)

            # Navigate customer through booking wizard to Step 5 Checkout
            fill_wizard_to_step5(pc, cust_email)

            # Screenshot 1: Premium checkout desktop light mode
            assert_no_overflow(pc, "BookParcelCheckoutStep5")
            pc.set_viewport_size({"width": 1440, "height": 900})
            pc.wait_for_timeout(150)
            pc.screenshot(path=str(SHOT_DIR / "01_checkout_desktop_light.png"), full_page=True)

            # Expand policy details & test Back navigation preservation
            pc.click('[data-testid="toggle-policy-details-btn"]')
            pc.wait_for_selector('.checkout-policy-expanded', timeout=5000)
            pc.click('[data-testid="checkout-back-btn"]')
            pc.wait_for_selector('[data-testid="booking-step-4"]', timeout=5000)
            pc.click('button:has-text("Next")')
            pc.wait_for_selector('[data-testid="booking-step-5"]', timeout=5000)

            # Screenshot 4: UPI selected + verify dynamic CTA text
            pc.click('[data-testid="pay-method-upi"]')
            assert "Continue to Test Payment" in pc.locator('[data-testid="confirm-booking-btn"]').inner_text()
            pc.locator('[data-testid="payment-method-selector"]').scroll_into_view_if_needed()
            pc.screenshot(path=str(SHOT_DIR / "04_upi_selected.png"))

            # Screenshot 5: Card selection + keyboard arrow navigation test + Net Banking check
            pc.click('[data-testid="pay-method-debit_card"]')
            assert pc.get_attribute('[data-testid="pay-method-debit_card"]', "aria-checked") == "true"
            pc.keyboard.press("ArrowDown")
            assert pc.get_attribute('[data-testid="pay-method-credit_card"]', "aria-checked") == "true"
            pc.screenshot(path=str(SHOT_DIR / "05_card_selected.png"))
            pc.keyboard.press("ArrowDown")
            assert pc.get_attribute('[data-testid="pay-method-net_banking"]', "aria-checked") == "true"

            # Screenshot 6: COD selected + verify dynamic COD button text
            pc.click('[data-testid="pay-method-cod"]')
            assert "Confirm COD Booking" in pc.locator('[data-testid="confirm-booking-btn"]').inner_text()
            pc.screenshot(path=str(SHOT_DIR / "06_cod_selected.png"))

            # Screenshot 2: Dark Mode Checkout (scroll top cleanly before full-page shot)
            pc.click('[data-testid="theme-toggle"]')
            pc.evaluate("window.scrollTo(0, 0)")
            pc.wait_for_timeout(200)
            pc.screenshot(path=str(SHOT_DIR / "02_checkout_desktop_dark.png"), full_page=True)
            pc.click('[data-testid="theme-toggle"]')
            pc.wait_for_timeout(150)

            # Screenshot 3: Mobile Checkout (390px + 320px overflow check already passed above!)
            pc.set_viewport_size({"width": 390, "height": 844})
            pc.evaluate("window.scrollTo(0, 0)")
            pc.wait_for_timeout(200)
            pc.screenshot(path=str(SHOT_DIR / "03_checkout_mobile_390.png"), full_page=True)
            pc.set_viewport_size({"width": 1440, "height": 900})

            # Book Booking #1 as Unpaid UPI (left pending) for Agent Assignment Block test
            pc.click('[data-testid="pay-method-upi"]')
            pc.click('[data-testid="confirm-booking-btn"]')
            pc.wait_for_selector('[data-testid="booking-confirmation"]', timeout=15000)
            unpaid_tracking = pc.locator('[data-testid="booking-confirmation"] strong.detail-value').first.inner_text().strip()
            created_tracking_ids.append(unpaid_tracking)

            # Screenshot 8: Pending / Failure sandbox feedback -> simulate fail -> screenshot -> retry -> success
            pc.click('[data-testid="sandbox-pay-fail-btn"]')
            pc.wait_for_selector('[data-testid="sandbox-pay-error"]', timeout=10000)
            pc.screenshot(path=str(SHOT_DIR / "08_payment_pending_or_failure.png"))

            # Retry & keep Booking #2 as Paid UPI for Success + Assignable test, while Booking #1 above was failed/pending -> let's create Booking #2 as clean UPI Paid
            fill_wizard_to_step5(pc, cust_email)
            pc.click('[data-testid="pay-method-upi"]')
            pc.click('[data-testid="confirm-booking-btn"]')
            pc.wait_for_selector('[data-testid="booking-confirmation"]', timeout=15000)
            paid_tracking = pc.locator('[data-testid="booking-confirmation"] strong.detail-value').first.inner_text().strip()
            created_tracking_ids.append(paid_tracking)

            pc.click('[data-testid="sandbox-pay-success-btn"]')
            pc.wait_for_selector('[data-testid="payment-verified-footer"]', timeout=10000)
            pc.screenshot(path=str(SHOT_DIR / "07_sandbox_payment_success.png"))
            pc.evaluate("window.scrollTo(0, 0)")
            pc.wait_for_timeout(120)
            pc.screenshot(path=str(SHOT_DIR / "12_booking_confirmation.png"), full_page=True)

            # Check Improved My Payments Page + Gujarati localization + Responsive
            pc.goto(f"{FRONTEND_URL}/customer/payments", wait_until="networkidle")
            pc.wait_for_selector(f'[data-testid="tx-row-{unpaid_tracking}"]', timeout=12000)
            assert_no_overflow(pc, "CustomerPaymentsPage")
            pc.set_viewport_size({"width": 1440, "height": 900})
            pc.screenshot(path=str(SHOT_DIR / "11_my_payments_improved.png"), full_page=True)

            # Test Agent Portal Shipment Management:
            # Verify unpaid booking shows blocked hint + disabled button + paid booking succeeds!
            pa.goto(f"{FRONTEND_URL}/agent/shipments", wait_until="networkidle")
            pa.wait_for_selector(f'[data-testid="agent-parcel-row-{unpaid_tracking}"]', timeout=15000)
            assert_no_overflow(pa, "AgentShipmentsSection")
            pa.set_viewport_size({"width": 1440, "height": 900})

            blocked_btn = pa.locator(f'[data-testid="shipments-assign-open-{unpaid_tracking}"]')
            assert blocked_btn.is_disabled(), "Assign button MUST be disabled for unpaid prepaid parcel"
            pa.wait_for_selector(f'[data-testid="assign-blocked-hint-{unpaid_tracking}"]', timeout=5000)
            pa.locator(f'[data-testid="agent-parcel-row-{unpaid_tracking}"]').scroll_into_view_if_needed()
            pa.screenshot(path=str(SHOT_DIR / "09_agent_assign_blocked_unpaid.png"))

            # Assign verified paid booking cleanly & capture screenshot 10
            pa.click(f'[data-testid="shipments-assign-open-{paid_tracking}"]')
            pa.wait_for_selector(f'[data-testid="shipments-assign-select-{paid_tracking}"]', timeout=5000)
            exec_opts = pa.locator(f'[data-testid="shipments-assign-select-{paid_tracking}"] option').all()
            chosen_exec = ""
            for o in exec_opts:
                ov = o.get_attribute("value") or ""
                if "P16 UI Exec" in o.inner_text():
                    chosen_exec = ov
                    break
            assert chosen_exec, "P16 UI Exec missing in executive dropdown"
            pa.select_option(f'[data-testid="shipments-assign-select-{paid_tracking}"]', chosen_exec)
            pa.click(f'[data-testid="shipments-assign-confirm-{paid_tracking}"]')
            pa.wait_for_selector('[data-testid="toast-notification"]', timeout=10000)
            pa.wait_for_selector(f'[data-testid="agent-parcel-row-{paid_tracking}"]:has-text("P16 UI Exec")', timeout=10000)
            pa.screenshot(path=str(SHOT_DIR / "10_agent_assign_success.png"))

            # Also verify language switching (EN -> GU -> HI) on checkout renders clean translated headings
            pc.goto(f"{FRONTEND_URL}/book", wait_until="networkidle")
            pc.select_option('[data-testid="language-selector"]', "gu")
            pc.wait_for_timeout(150)
            assert "બુક" in pc.locator("h1").inner_text() or "પાર્સલ" in pc.locator("h1").inner_text()
            pc.select_option('[data-testid="language-selector"]', "hi")
            pc.wait_for_timeout(150)
            assert "पार्सल" in pc.locator("h1").inner_text()
            pc.select_option('[data-testid="language-selector"]', "en")

            print("[PASS] Phase 16 All 12 Screenshots, Checkout UX, Assignment Feedback, Dark/Lang & 5 Responsive Widths Passed!")
            ctx_cust.close()
            ctx_agent.close()
            browser.close()
    finally:
        run_node_db("""
          const { ObjectId } = mongoose.Types;
          if (args.trackings.length) {
            const pDocs = await db.collection('Parcel').find({ trackingId: { $in: args.trackings } }).toArray();
            const pIds = pDocs.map(d => d._id);
            if (pIds.length) {
              await db.collection('PaymentTransaction').deleteMany({ parcelId: { $in: pIds } });
              await db.collection('RefundTransaction').deleteMany({ parcelId: { $in: pIds } });
              await db.collection('Parcel').deleteMany({ _id: { $in: pIds } });
            }
          }
          if (args.userIds.length) {
            const uIds = args.userIds.map(id => new ObjectId(id));
            await db.collection('Notification').deleteMany({ userId: { $in: uIds } });
            await db.collection('Customer').deleteMany({ _id: { $in: uIds } });
          }
          console.log(JSON.stringify({ ok: true }));
        """, {"trackings": created_tracking_ids, "userIds": temp_user_ids})

    after = run_node_db("""
      console.log(JSON.stringify({
        customers: await db.collection('Customer').countDocuments({}),
        parcels: await db.collection('Parcel').countDocuments({}),
        payments: await db.collection('PaymentTransaction').countDocuments({}),
      }));
    """)
    print("[Post-Cleanup Atlas Counts]", after)
    assert after == baseline, f"Baseline mismatch! Before={baseline}, After={after}"
    assert len(runtime_errors) == 0, f"Runtime browser errors detected: {runtime_errors}"
    print("ALL PHASE 16 BROWSER TESTS PASSED!")


if __name__ == "__main__":
    main()
