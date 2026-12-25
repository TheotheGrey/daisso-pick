/* okpick.me 투자 계산기 공용 계산 코어 (DOM 없음 · 2026-12-26)
   - invest-calc.html · stock-calc.html 에서 사용
   - Node 테스트: require('./assets/calc-core.js')
   기준: 2026년 12월 현행 세법 (조세특례제한법 §91의18, 소득세법 §59의3·§103·§104·§129, 지방세법, 증권거래세법 시행령 §5) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OkCalc = factory();
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var D = {
    /* ISA (현행 · 2026.12) */
    ISA_ANNUAL_LIMIT: 20000000,     // 연 납입한도 2,000만원 (미사용 한도 이월 가능)
    ISA_TOTAL_LIMIT: 100000000,     // 총 납입한도 1억원
    ISA_EXEMPT_GENERAL: 2000000,    // 일반형 비과세 한도 200만원 (의무가입 3년 전체 순이익)
    ISA_EXEMPT_LOW: 4000000,        // 서민형·농어민형 비과세 한도 400만원
    ISA_TAX_RATE: 0.099,            // 초과분 9% 분리과세 + 지방소득세 0.9%
    /* 연금저축·IRP (2026년 귀속) */
    PENSION_CREDIT_LIMIT: { pension: 6000000, both: 9000000 },
    PENSION_CREDIT_RATE: { low: 0.165, high: 0.132 }, // 총급여 5,500만원 이하 / 초과 (지방소득세 포함)
    /* 배당 */
    GENERAL_TAX_RATE: 0.154,        // 국내 배당 14% + 지방소득세 1.4%
    US_DIVIDEND_TAX_RATE: 0.15,     // 미국 배당 현지 원천징수 15% (한미 조세조약)
    FINANCIAL_INCOME_THRESHOLD: 20000000, // 금융소득종합과세 기준 2,000만원
    /* 해외주식 양도소득세 */
    CAPITAL_GAINS_DEDUCTION: 2500000, // 기본공제 연 250만원 (국내 과세대상 주식과 합산 1회)
    CAPITAL_GAINS_RATE: 0.22,         // 소득세 20% + 지방소득세 2%
    CAPITAL_GAINS_RATE_SME: 0.11      // 해외상장 중소기업 주식 10% + 1%
  };

  function n(v) { var x = Number(v); return isFinite(x) ? x : 0; }
  function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }

  /* ── 1. 복리 계산기 ─────────────────────────────────────────
     초기금은 월 복리, 월 적립금은 매월 말 적립 가정.
     월 수익률 rm = (1 + 연수익률)^(1/12) − 1 */
  function compound(opts) {
    opts = opts || {};
    var principal = Math.max(0, n(opts.principal));
    var monthly = Math.max(0, n(opts.monthly));
    var rate = clamp(n(opts.ratePct), -99, 200) / 100;
    var years = clamp(Math.round(n(opts.years)), 0, 80);
    var rm = Math.pow(1 + rate, 1 / 12) - 1;
    var schedule = [];
    for (var t = 0; t <= years; t++) {
      var months = t * 12;
      var g = Math.pow(1 + rm, months);
      var growth = Math.abs(rm) < 1e-12 ? monthly * months : monthly * (g - 1) / rm;
      var balance = principal * g + growth;
      var paid = principal + monthly * months;
      schedule.push({ year: t, principal: paid, gain: balance - paid, balance: balance });
    }
    var last = schedule[schedule.length - 1];
    return {
      final: last.balance,
      principalTotal: last.principal,
      gain: last.gain,
      returnPct: last.principal > 0 ? last.gain / last.principal * 100 : 0,
      schedule: schedule
    };
  }

  /* ── 2. 배당금·DRIP 계산기 ──────────────────────────────────
     taxMode: 'kr' | 'us' | 'isaGeneral' | 'isaLow' | 'pension' */
  function dividendTax(gross, mode) {
    gross = Math.max(0, n(gross));
    if (mode === 'kr') return gross * D.GENERAL_TAX_RATE;
    if (mode === 'us') return gross * D.US_DIVIDEND_TAX_RATE;
    if (mode === 'isaGeneral') return Math.max(0, gross - D.ISA_EXEMPT_GENERAL) * D.ISA_TAX_RATE;
    if (mode === 'isaLow') return Math.max(0, gross - D.ISA_EXEMPT_LOW) * D.ISA_TAX_RATE;
    if (mode === 'pension') return 0; /* 과세이연: 운용 중 0원 */
    return gross * D.GENERAL_TAX_RATE;
  }

  function dividend(opts) {
    opts = opts || {};
    var amount = Math.max(0, n(opts.amount));
    var yieldPct = clamp(n(opts.yieldPct), 0, 100);
    var mode = opts.taxMode || 'kr';
    var years = clamp(Math.round(n(opts.years == null ? 10 : opts.years)), 0, 60);

    var grossAnnual = amount * yieldPct / 100;
    var taxAnnual = dividendTax(grossAnnual, mode);
    var netAnnual = grossAnnual - taxAnnual;

    /* DRIP: 세후 배당을 매년 말 재투자 / 재투자 안 함(현금 보유) 비교 */
    var bal = amount, totalGross = 0, totalTax = 0, totalNet = 0;
    var schedule = [{ year: 0, value: bal, gross: 0, tax: 0, net: 0 }];
    for (var y = 1; y <= years; y++) {
      var g = bal * yieldPct / 100;
      var t = dividendTax(g, mode);
      var net = g - t;
      bal = bal + net;
      totalGross += g; totalTax += t; totalNet += net;
      schedule.push({ year: y, value: bal, gross: g, tax: t, net: net });
    }
    var noReinvestValue = amount + netAnnual * years;

    return {
      amount: amount, yieldPct: yieldPct, taxMode: mode, years: years,
      grossAnnual: grossAnnual, grossMonthly: grossAnnual / 12,
      taxAnnual: taxAnnual, netAnnual: netAnnual, netMonthly: netAnnual / 12,
      effectiveTaxPct: grossAnnual > 0 ? taxAnnual / grossAnnual * 100 : 0,
      drip: {
        years: years,
        finalValue: bal,
        totalGross: totalGross,
        totalTax: totalTax,
        totalNet: totalNet,
        noReinvestValue: noReinvestValue,
        compoundBonus: bal - noReinvestValue,
        schedule: schedule
      }
    };
  }

  /* ── 3. ISA / 연금저축 절세 비교 ────────────────────────────
     매년 말 납입·연 복리 가정.
     isaType: 'general'(비과세 200만) | 'low'(서민형·농어민형 400만)
     salaryBand: 'low'(총급여 5,500만 이하 16.5%) | 'high'(초과 13.2%)
     pensionType: 'pension'(연금저축 600만) | 'both'(연금저축+IRP 900만) */
  function annuityValue(deposit, ratePct, years) {
    var r = clamp(n(ratePct), -99, 100) / 100;
    var dep = Math.max(0, n(deposit));
    var y = clamp(Math.round(n(years)), 0, 60);
    var bal = 0;
    for (var i = 0; i < y; i++) bal = bal * (1 + r) + dep;
    var principal = dep * y;
    return { final: bal, principal: principal, gain: bal - principal };
  }

  function taxCompare(opts) {
    opts = opts || {};
    var deposit = Math.max(0, n(opts.annualDeposit));
    var ratePct = clamp(n(opts.ratePct), -99, 100);
    var years = clamp(Math.round(n(opts.years == null ? 3 : opts.years)), 0, 60);
    var isaLow = opts.isaType === 'low';
    var salaryLow = opts.salaryBand === 'low';
    var pensionType = opts.pensionType === 'both' ? 'both' : 'pension';
    var r = ratePct / 100;

    /* 일반계좌 (과세대상 금융소득 15.4%) */
    var gen = annuityValue(deposit, ratePct, years);
    var genTax = Math.max(0, gen.gain) * D.GENERAL_TAX_RATE;
    var genFinal = gen.principal + gen.gain - genTax;

    /* ISA (연 2,000만원 · 총 1억원 한도 적용) */
    var isaBal = 0, isaPaid = 0;
    for (var i = 0; i < years; i++) {
      var room = Math.max(0, Math.min(D.ISA_ANNUAL_LIMIT, D.ISA_TOTAL_LIMIT - isaPaid));
      var dep = Math.min(deposit, room);
      isaPaid += dep;
      isaBal = isaBal * (1 + r) + dep;
    }
    var isaGain = isaBal - isaPaid;
    var exempt = isaLow ? D.ISA_EXEMPT_LOW : D.ISA_EXEMPT_GENERAL;
    var isaTax = Math.max(0, isaGain - exempt) * D.ISA_TAX_RATE;
    var isaFinal = isaPaid + isaGain - isaTax;

    /* 연금저축·IRP (운용 중 과세이연 + 세액공제) */
    var pen = annuityValue(deposit, ratePct, years);
    var penLimit = D.PENSION_CREDIT_LIMIT[pensionType];
    var creditRate = salaryLow ? D.PENSION_CREDIT_RATE.low : D.PENSION_CREDIT_RATE.high;
    var creditBase = Math.min(deposit, penLimit);
    var credit = creditBase * creditRate;
    var penFinal = pen.principal + pen.gain + credit;

    return {
      years: years, ratePct: ratePct, annualDeposit: deposit,
      general: {
        key: 'general', label: '일반계좌', principal: gen.principal, gain: gen.gain,
        tax: genTax, afterTaxGain: gen.gain - genTax, final: genFinal, saving: 0
      },
      isa: {
        key: 'isa', label: 'ISA', principal: isaPaid, gain: isaGain,
        tax: isaTax, afterTaxGain: isaGain - isaTax, final: isaFinal,
        saving: genTax - isaTax, exempt: exempt,
        capped: isaPaid < deposit * years,
        limitAnnual: D.ISA_ANNUAL_LIMIT, limitTotal: D.ISA_TOTAL_LIMIT
      },
      pension: {
        key: 'pension', label: '연금저축·IRP', principal: pen.principal, gain: pen.gain,
        tax: 0, afterTaxGain: pen.gain, final: penFinal,
        saving: genTax + credit,
        credit: credit, creditBase: creditBase, creditRate: creditRate,
        creditLimit: penLimit, deferred: true
      }
    };
  }

  /* ── 4. 물타기·평단가 계산기 ──────────────────────────────── */
  function avgDown(opts) {
    opts = opts || {};
    var avg = Math.max(0, n(opts.avgPrice));
    var qty = Math.max(0, n(opts.quantity));
    var addPrice = Math.max(0, n(opts.addPrice));
    var addQty = Math.max(0, n(opts.addQuantity));
    var target = n(opts.targetPrice);

    var baseCost = avg * qty;
    var addCost = addPrice * addQty;
    var totalCost = baseCost + addCost;
    var totalQty = qty + addQty;
    var newAvg = totalQty > 0 ? totalCost / totalQty : 0;

    var res = {
      totalQty: totalQty, baseCost: baseCost, addCost: addCost, totalCost: totalCost,
      newAvg: newAvg, avgDelta: newAvg - avg,
      avgChangePct: avg > 0 ? (newAvg - avg) / avg * 100 : 0,
      riseFromAddPct: addPrice > 0 && newAvg > 0 ? (newAvg - addPrice) / addPrice * 100 : 0,
      target: null
    };
    if (target > 0 && newAvg > 0) {
      res.target = {
        price: target,
        returnPct: (target - newAvg) / newAvg * 100,
        pnl: (target - newAvg) * totalQty,
        totalReturnPct: totalCost > 0 ? (target * totalQty - totalCost) / totalCost * 100 : 0
      };
    }
    return res;
  }

  /* ── 5. 수익률·손익분기점 계산기 ────────────────────────────
     수수료율은 매수·매도 각각, 증권거래세(농특세 포함)는 매도 금액에만 부과 */
  function tradePnl(opts) {
    opts = opts || {};
    var buy = Math.max(0, n(opts.buyPrice));
    var sell = Math.max(0, n(opts.sellPrice));
    var qty = Math.max(0, n(opts.quantity == null ? 1 : opts.quantity));
    var feePct = clamp(n(opts.feePct), 0, 10);
    var taxPct = clamp(n(opts.taxPct), 0, 10);

    var buyAmount = buy * qty;
    var sellAmount = sell * qty;
    var buyFee = buyAmount * feePct / 100;
    var sellFee = sellAmount * feePct / 100;
    var tax = sellAmount * taxPct / 100;
    var cost = buyAmount + buyFee;
    var proceeds = sellAmount - sellFee - tax;
    var netPnl = proceeds - cost;
    var denom = 1 - feePct / 100 - taxPct / 100;
    var breakEven = qty > 0 && denom > 0 ? cost / (qty * denom) : Infinity;

    return {
      qty: qty, buyPrice: buy, sellPrice: sell, feePct: feePct, taxPct: taxPct,
      buyAmount: buyAmount, sellAmount: sellAmount,
      buyFee: buyFee, sellFee: sellFee, tax: tax,
      cost: cost, proceeds: proceeds,
      grossPnl: sellAmount - buyAmount, netPnl: netPnl,
      returnPct: cost > 0 ? netPnl / cost * 100 : 0,
      breakEvenPrice: breakEven
    };
  }

  /* ── 6. 해외주식 양도소득세 계산기 ──────────────────────────
     (연간 양도차익 − 기본공제 250만원) × 22% (소득세 20% + 지방소득세 2%) */
  function capitalGainsTax(opts) {
    opts = opts || {};
    var gain = n(opts.gain);
    var deduction = opts.deduction == null ? D.CAPITAL_GAINS_DEDUCTION : Math.max(0, n(opts.deduction));
    var rate = opts.rate == null ? D.CAPITAL_GAINS_RATE : n(opts.rate);
    var taxable = Math.max(0, gain - deduction);
    var total = taxable * rate;
    var incomeTax = total * 10 / 11;
    var localTax = total * 1 / 11;
    return {
      gain: gain, deduction: deduction, taxable: taxable, rate: rate,
      incomeTax: incomeTax, localTax: localTax, totalTax: total,
      afterTax: gain - total,
      effectiveRatePct: gain > 0 ? total / gain * 100 : 0,
      deductionLeft: Math.max(0, deduction - Math.max(0, gain))
    };
  }

  return {
    DEFAULTS: D,
    compound: compound,
    dividendTax: dividendTax,
    dividend: dividend,
    annuityValue: annuityValue,
    taxCompare: taxCompare,
    avgDown: avgDown,
    tradePnl: tradePnl,
    capitalGainsTax: capitalGainsTax
  };
});
