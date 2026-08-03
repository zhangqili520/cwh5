/**
 * ============================================================
 * 企业利润分红最优节税测算系统 - 核心算法引擎 v1.0
 * Enterprise Dividend Tax Optimization Calculator Engine
 * ============================================================
 * 适用：2026年度中国现行税法政策
 * 功能：8大合规分红路径自动测算、最优方案筛选、合规风控校验
 * ============================================================
 */

(function (root) {
  'use strict';

  // ==================== 一、税法常量定义 ====================

  /** 个人所得税 - 综合所得（工资薪金）年度税率表 */
  const SALARY_TAX_TABLE = [
    { upper: 36000,   rate: 0.03, deduction: 0 },
    { upper: 144000,  rate: 0.10, deduction: 2520 },
    { upper: 300000,  rate: 0.20, deduction: 16920 },
    { upper: 420000,  rate: 0.25, deduction: 31920 },
    { upper: 660000,  rate: 0.30, deduction: 52920 },
    { upper: 960000,  rate: 0.35, deduction: 85920 },
    { upper: Infinity, rate: 0.45, deduction: 181920 }
  ];

  /** 个人所得税 - 全年一次性奖金（年终奖）月度税率表 */
  const BONUS_TAX_TABLE = [
    { upper: 3000,    rate: 0.03, deduction: 0 },
    { upper: 12000,   rate: 0.10, deduction: 210 },
    { upper: 25000,   rate: 0.20, deduction: 1410 },
    { upper: 35000,   rate: 0.25, deduction: 2660 },
    { upper: 55000,   rate: 0.30, deduction: 4410 },
    { upper: 80000,   rate: 0.35, deduction: 7160 },
    { upper: Infinity, rate: 0.45, deduction: 15160 }
  ];

  /** 个人所得税 - 经营所得（个体/个独）五级超额累进税率表 */
  const BUSINESS_TAX_TABLE = [
    { upper: 30000,   rate: 0.05, deduction: 0 },
    { upper: 90000,   rate: 0.10, deduction: 1500 },
    { upper: 300000,  rate: 0.20, deduction: 10500 },
    { upper: 500000,  rate: 0.30, deduction: 40500 },
    { upper: Infinity, rate: 0.35, deduction: 65500 }
  ];

  // ==================== 二、政策参数（可更新） ====================

  const DEFAULT_POLICY = {
    // --- 企业所得税 ---
    corpTaxRate: 0.25,                    // 标准企业所得税税率
    smallProfitThreshold: 3000000,        // 小微企业年应纳税所得额上限（300万）
    smallProfitEffectiveRate: 0.05,       // 小微企业实际所得税率（5%）
    // --- 个人所得税 ---
    dividendTaxRate: 0.20,                // 利息股息红利所得个税税率
    salaryAnnualDeduction: 60000,         // 综合所得年度基本减除费用
    // --- 增值税 ---
    smallTaxpayerVatRate: 0.01,           // 小规模纳税人增值税征收率（1%）
    smallTaxpayerThreshold: 10000000,     // 小规模纳税人年销售额标准（1000万）
    vatHalfReduction: true,               // 小规模纳税人"六税两税"减半优惠
    // --- 附加税费 ---
    surchargeHalfReduction: true,         // 附加税费减半征收
    // --- 小微企业认定标准 ---
    smallProfitEmployeeLimit: 300,        // 从业人数上限
    smallProfitAssetLimit: 50000000,      // 资产总额上限（5000万）
    // --- 居民企业免税分红 ---
    residentDividendExemptMonths: 12,     // 持股满12个月免税
    // --- 经营所得核定征收（参考值） ---
    businessDeemedProfitRate: 0.10,       // 核定利润率（10%，可调整）
  };

  // ==================== 三、基础计算工具函数 ====================

  /** 安全数字转换 */
  function n(val, fallback) {
    if (fallback === undefined) fallback = 0;
    var num = Number(val);
    return isNaN(num) || !isFinite(num) ? fallback : num;
  }

  /** 可分配利润获取（为0或未设置时自动回退到利润值） */
  function getDistributable(enterprise) {
    var d = n(enterprise.distributableProfit, 0);
    return d > 0 ? d : n(enterprise.profit);
  }

  /** 通用累进税率计算 */
  function calcProgressiveTax(taxableIncome, taxTable) {
    if (taxableIncome <= 0) return 0;
    for (var i = 0; i < taxTable.length; i++) {
      if (taxableIncome <= taxTable[i].upper) {
        return Math.max(0, taxableIncome * taxTable[i].rate - taxTable[i].deduction);
      }
    }
    // 超过最高档
    var last = taxTable[taxTable.length - 1];
    return Math.max(0, taxableIncome * last.rate - last.deduction);
  }

  /** 年终奖单独计税（月度税率表，不扣除基本减除） */
  function calcBonusTaxSeparate(bonus) {
    if (bonus <= 0) return 0;
    var monthly = bonus / 12;
    for (var i = 0; i < BONUS_TAX_TABLE.length; i++) {
      if (monthly <= BONUS_TAX_TABLE[i].upper) {
        return Math.max(0, bonus * BONUS_TAX_TABLE[i].rate - BONUS_TAX_TABLE[i].deduction);
      }
    }
    var last = BONUS_TAX_TABLE[BONUS_TAX_TABLE.length - 1];
    return Math.max(0, bonus * last.rate - last.deduction);
  }

  /** 判断是否为小微企业（优先尊重用户手动选择） */
  function isSmallProfitEnterprise(enterprise) {
    // 用户在前端明确选择了"小微企业"
    if (enterprise.isSmallProfit === true || enterprise.isSmallProfit === 'true') return true;
    // 未指定时自动判断
    var profit = n(enterprise.profit);
    return profit > 0 && profit <= DEFAULT_POLICY.smallProfitThreshold;
  }

  /** 获取企业适用所得税率 */
  function getCorpTaxRate(enterprise) {
    if (isSmallProfitEnterprise(enterprise)) {
      return DEFAULT_POLICY.smallProfitEffectiveRate;
    }
    return n(enterprise.corpTaxRate) || DEFAULT_POLICY.corpTaxRate;
  }

  /** 格式化金额（万元） */
  function fmtWan(amount) {
    return (amount / 10000).toFixed(2) + '万';
  }

  /** 格式化百分比 */
  function fmtPct(rate) {
    return (rate * 100).toFixed(2) + '%';
  }

  // ==================== 四、八大分红路径测算 ====================

  /**
   * 路径1：自然人直接分红
   * 模型：企业缴所得税 → 税后利润分红 → 20%个税
   */
  function calcPath1_DirectDividend(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);

    // 企业所得税
    var corpRate = getCorpTaxRate(enterprise);
    var corpTax = profit * corpRate;
    var afterCorpProfit = profit - corpTax;

    // 该股东可分配利润
    var shareDividend = Math.min(afterCorpProfit * ratio, distributable * ratio);

    // 分红个税（20%）
    var personalTax = shareDividend * policy.dividendTaxRate;

    // 税后到手
    var afterTax = shareDividend - personalTax;
    var totalTax = corpTax * ratio + personalTax;
    var effectiveRate = (afterTax + totalTax) > 0 ? totalTax / (afterTax + totalTax) : 0;

    return {
      name: '自然人直接分红',
      code: 'direct_dividend',
      applicable: true,
      corpTax: corpTax * ratio,
      personalTax: personalTax,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: shareDividend,
      risks: [],
      policyRef: '《个人所得税法》第三条：利息、股息、红利所得，适用比例税率20%',
      applicableDesc: '所有自然人股东，最常见的分红方式',
      pros: '操作简单，无特殊要求',
      cons: '综合税负较高，无节税空间',
      difficulty: 1, // 落地难度 1-5
      riskLevel: 1   // 风险等级 1-5
    };
  }

  /**
   * 路径2：薪酬+年终奖拆分节税
   * 模型：分红转化为工资+年终奖，利用基本扣除和低税率区间
   * 通过暴力搜索找到最优工资/奖金拆分比例
   */
  function calcPath2_SalaryBonus(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);
    var specialDeductions = n(shareholder.specialDeductions); // 专项附加扣除
    var corpRate = getCorpTaxRate(enterprise);
    var baseDeduction = policy.salaryAnnualDeduction;

    // 该股东可分配总额（分红金额）
    var afterCorpProfit = profit - profit * corpRate;
    var targetAmount = Math.min(afterCorpProfit * ratio, distributable * ratio);

    var bestSalary = 0;
    var bestBonus = 0;
    var bestTotalTax = Infinity;
    var bestCorpTax = 0;
    var bestPersonalTax = 0;

    // 暴力搜索最优工资（以1000元为步长）
    var step = 1000;
    var maxSalary = Math.min(targetAmount + baseDeduction, 960000); // 不超过最高税率档

    for (var salary = 0; salary <= maxSalary; salary += step) {
      var remaining = targetAmount - salary;
      if (remaining < 0) remaining = 0;
      var bonus = remaining;

      // === 个人端 ===
      // 工资个税
      var salaryTaxable = Math.max(0, salary - baseDeduction - specialDeductions);
      var salaryTax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE);

      // 年终奖个税（单独计税）
      var bonusTax = calcBonusTaxSeparate(bonus);

      // 个人总税
      var personalTax = salaryTax + bonusTax;

      // === 企业端 ===
      // 工资作为税前扣除，减少企业利润
      var adjustedProfit = profit - salary * ratio; // 只按持股比例对应的工资扣除
      if (adjustedProfit < 0) adjustedProfit = 0;

      // 重新计算企业所得税
      var adjustedCorpRate;
      if (isSmallProfitEnterprise(enterprise)) {
        adjustedCorpRate = DEFAULT_POLICY.smallProfitEffectiveRate;
      } else {
        adjustedCorpRate = corpRate;
      }
      var corpTax = adjustedProfit * adjustedCorpRate;

      // 总税负（企业+个人）
      var totalTax = corpTax * ratio + personalTax;

      if (totalTax < bestTotalTax) {
        bestTotalTax = totalTax;
        bestSalary = salary;
        bestBonus = bonus;
        bestCorpTax = corpTax * ratio;
        bestPersonalTax = personalTax;
      }
    }

    // 精确优化（在最优点附近以100元步长微调）
    var searchStart = Math.max(0, bestSalary - step);
    var searchEnd = bestSalary + step;
    for (var salary = searchStart; salary <= searchEnd; salary += 100) {
      var remaining = targetAmount - salary;
      if (remaining < 0) remaining = 0;
      var bonus = remaining;

      var salaryTaxable = Math.max(0, salary - baseDeduction - specialDeductions);
      var salaryTax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE);
      var bonusTax = calcBonusTaxSeparate(bonus);
      var personalTax = salaryTax + bonusTax;

      var adjustedProfit = profit - salary * ratio;
      if (adjustedProfit < 0) adjustedProfit = 0;
      var adjustedCorpRate = isSmallProfitEnterprise(enterprise) ? DEFAULT_POLICY.smallProfitEffectiveRate : corpRate;
      var corpTax = adjustedProfit * adjustedCorpRate;
      var totalTax = corpTax * ratio + personalTax;

      if (totalTax < bestTotalTax) {
        bestTotalTax = totalTax;
        bestSalary = salary;
        bestBonus = bonus;
        bestCorpTax = corpTax * ratio;
        bestPersonalTax = personalTax;
      }
    }

    var afterTax = targetAmount - bestPersonalTax;
    var preTaxAmount = profit * ratio; // 税前利润中该股东应占份额
    var effectiveRate = preTaxAmount > 0 ? bestTotalTax / preTaxAmount : 0;

    // 风险判断
    var risks = [];
    if (bestSalary > 500000) risks.push({ level: 'warning', msg: '年薪超50万，需确保与岗位职责匹配' });
    if (bestSalary === 0 && targetAmount > 0) risks.push({ level: 'warning', msg: '未安排工资，全部走年终奖，可能不够优化' });
    if (bestBonus > 144000 * 12) risks.push({ level: 'danger', msg: '年终奖金额过高，边际税率可能超过分红税率' });

    return {
      name: '薪酬+年终奖拆分',
      code: 'salary_bonus',
      applicable: true,
      corpTax: bestCorpTax,
      personalTax: bestPersonalTax,
      totalTax: bestTotalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: targetAmount,
      optimalSalary: bestSalary,
      optimalBonus: bestBonus,
      risks: risks,
      policyRef: '《个人所得税法》综合所得3%-45%超额累进 + 年终奖单独计税政策',
      applicableDesc: '在职股东、小额分红（<50万）效果最佳',
      pros: '充分利用基本减除费用和低税率区间，小额分红节税显著',
      cons: '需实际发放工资、缴纳社保，分红金额大时边际税率可能超过20%',
      difficulty: 2,
      riskLevel: 1
    };
  }

  /**
   * 路径3：法人股东控股免税分红
   * 模型：居民企业持股满12个月，分红免征企业所得税
   */
  function calcPath3_CorporateShareholder(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);
    var holdingMonths = n(shareholder.holdingMonths);
    var isResident = shareholder.type === 'corporate';

    var corpRate = getCorpTaxRate(enterprise);
    var corpTax = profit * corpRate;
    var afterCorpProfit = profit - corpTax;
    var shareDividend = Math.min(afterCorpProfit * ratio, distributable * ratio);

    var personalTax = 0;
    var exempt = false;

    if (isResident && holdingMonths >= policy.residentDividendExemptMonths) {
      // 居民企业持股满12个月，分红免税
      exempt = true;
      personalTax = 0;
    } else if (isResident && holdingMonths < policy.residentDividendExemptMonths) {
      // 持股不满12个月，需缴企业所得税（但可抵扣）
      personalTax = 0; // 法人股东不缴个税，但可能需缴企业所得税
      // 简化处理：持股不满12个月按25%缴企业所得税
      personalTax = shareDividend * DEFAULT_POLICY.corpTaxRate;
    } else {
      // 非法人股东不适用此路径
      personalTax = shareDividend * policy.dividendTaxRate;
    }

    var totalTax = corpTax * ratio + personalTax;
    var afterTax = shareDividend - personalTax;
    var effectiveRate = (afterTax + totalTax) > 0 ? totalTax / (afterTax + totalTax) : 0;

    var risks = [];
    if (!isResident) {
      risks.push({ level: 'danger', msg: '此路径仅适用于法人股东（居民企业），当前股东为自然人' });
    } else if (holdingMonths < policy.residentDividendExemptMonths) {
      risks.push({ level: 'warning', msg: '持股未满12个月，暂不满足免税条件' });
    }

    return {
      name: '法人股东控股免税分红',
      code: 'corporate_shareholder',
      applicable: true,
      corpTax: corpTax * ratio,
      personalTax: personalTax,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: shareDividend,
      isExempt: exempt,
      dividendExempt: exempt, // 分红环节是否免税
      risks: risks,
      policyRef: '《企业所得税法》第二十六条：符合条件的居民企业之间的股息、红利等权益性投资收益为免税收入',
      applicableDesc: '法人股东（居民企业）持股满12个月',
      pros: exempt ? '分红环节零税负，综合税负最低' : '分红环节免税，但需满足持股期限要求',
      cons: '需提前设立控股公司，增加架构成本；资金在控股公司层面',
      difficulty: 3,
      riskLevel: 1
    };
  }

  /**
   * 路径4：经营所得转化（个体/个独）
   * 模型：通过个体户/个独企业与主体公司业务合作，将利润转化为经营所得
   * 注意：此路径下利润全额转入个体户，主体企业不产生企业所得税
   */
  function calcPath4_BusinessConversion(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);

    // 此路径核心逻辑：利润全额转入个体户/个独，主体企业不产生企业所得税
    // revenue = 转入个体户的经营收入（= 可分配利润总额 × 持股比例）
    var revenue = distributable * ratio;

    // 主体企业所得税为0（利润已通过业务合作形式转出）
    var corpTax = 0;

    // 个体/个独：核定征收模式
    var deemedProfitRate = policy.businessDeemedProfitRate || 0.10;
    var taxableIncome = revenue * deemedProfitRate;

    // 增值税（小规模纳税人1%，季度≤30万免征）
    var quarterlyRevenue = revenue / 4;
    var vatRate = policy.smallTaxpayerVatRate;
    var vat = 0;
    if (quarterlyRevenue > 300000) {
      vat = revenue / (1 + vatRate) * vatRate;
    }

    // 附加税（城建税7%+教育附加3%+地方教育附加2%=12%，减半=6%）
    var surchargeRate = 0.12;
    if (policy.surchargeHalfReduction) surchargeRate = 0.06;
    var surcharge = vat * surchargeRate;

    // 经营所得个税（核定征收）
    var businessIncome = revenue / (1 + vatRate) - surcharge;
    var taxableBusinessIncome = businessIncome * deemedProfitRate;
    var personalTax = calcProgressiveTax(taxableBusinessIncome, BUSINESS_TAX_TABLE);

    // 如果查账征收（非核定），取核定和查账中更低的
    var personalTaxAudit = calcProgressiveTax(businessIncome, BUSINESS_TAX_TABLE);
    var effectivePersonalTax = Math.min(personalTax, personalTaxAudit);

    var totalTax = vat + surcharge + effectivePersonalTax;
    var afterTax = revenue - totalTax;
    var effectiveRate = revenue > 0 ? totalTax / revenue : 0;

    var risks = [];
    if (revenue > 10000000) {
      risks.push({ level: 'danger', msg: '年营收超1000万将强制转为一般纳税人，不再适用小规模优惠' });
    }
    risks.push({ level: 'warning', msg: '需有真实业务合作支撑，纯开票无实质业务属虚开发票' });
    risks.push({ level: 'info', msg: '各地核定征收政策差异大，需咨询当地税务机关' });

    return {
      name: '经营所得转化（个体/个独）',
      code: 'business_conversion',
      applicable: true,
      corpTax: 0, // 业务已转至个体户
      personalTax: effectivePersonalTax + vat + surcharge,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: revenue,
      vat: vat,
      surcharge: surcharge,
      businessIncomeTax: effectivePersonalTax,
      risks: risks,
      policyRef: '《个人所得税法》经营所得5%-35%超额累进；小规模纳税人增值税优惠；六税两税减半政策',
      applicableDesc: '有一定业务规模，可拆分部分业务至个体/个独',
      pros: '综合税负较低，尤其核定征收模式下节税效果显著',
      cons: '需真实业务支撑，存在被认定为虚开风险；各地政策差异大',
      difficulty: 4,
      riskLevel: 3
    };
  }

  /**
   * 路径5：合规费用抵扣
   * 模型：通过合法费用列支减少可分配利润基数
   */
  function calcPath5_ExpenseDeduction(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);
    var deductibleExpenses = n(enterprise.deductibleExpenses);

    // 合规可抵扣费用项目（示例）
    // 包括：办公费、差旅费、业务招待费、通讯费、交通费、培训费等
    var defaultDeductible = profit * 0.15; // 假设15%的利润可通过合规费用列支
    var actualDeductible = deductibleExpenses > 0 ? deductibleExpenses : defaultDeductible;

    // 费用列支后的应纳税所得额
    var adjustedProfit = Math.max(0, profit - actualDeductible);

    // 企业所得税（费率根据企业类型确定，不因费用抵扣而改变企业性质）
    var corpRate = getCorpTaxRate(enterprise);
    var corpTax = adjustedProfit * corpRate;
    var afterCorpProfit = adjustedProfit - corpTax;

    // 分红个税（法人股东分红免税）
    var shareDividend = Math.min(afterCorpProfit * ratio, distributable * ratio);
    var personalTax = (shareholder.type === 'corporate') ? 0 : shareDividend * policy.dividendTaxRate;

    // 注意：费用列支部分如果以报销形式给到股东，则无需缴个税
    var expenseReimbursement = actualDeductible * ratio; // 股东获得的费用补偿

    var totalTax = corpTax * ratio + personalTax;
    var afterTax = shareDividend - personalTax + expenseReimbursement;
    var effectiveRate = (afterTax + totalTax) > 0 ? totalTax / (afterTax + totalTax) : 0;

    var risks = [];
    if (actualDeductible > profit * 0.30) {
      risks.push({ level: 'warning', msg: '费用列支比例超过利润30%，可能引起税务关注' });
    }
    risks.push({ level: 'warning', msg: '所有费用必须有真实、合法的发票和业务凭证支撑' });
    risks.push({ level: 'info', msg: '业务招待费按发生额60%扣除，且不超过当年营收0.5%' });

    return {
      name: '合规费用抵扣',
      code: 'expense_deduction',
      applicable: true,
      corpTax: corpTax * ratio,
      personalTax: personalTax,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: shareDividend,
      deductibleAmount: actualDeductible,
      expenseReimbursement: expenseReimbursement,
      risks: risks,
      policyRef: '《企业所得税法》第八条：企业实际发生的与取得收入有关的、合理的支出，准予在计算应纳税所得额时扣除',
      applicableDesc: '所有企业，尤其是有较多可列支费用的企业',
      pros: '操作简单，无需特殊架构，合规性强',
      cons: '节税空间有限，需真实费用凭证，不能虚构',
      difficulty: 1,
      riskLevel: 2
    };
  }

  /**
   * 路径6：小微企业优惠叠加
   * 模型：充分利用小微企业阶梯式所得税优惠后再分红
   */
  function calcPath6_SmallProfit(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);

    // 小微企业条件判断
    var isSmall = isSmallProfitEnterprise(enterprise);

    // 如果不满足小微条件，标记为不适用
    if (!isSmall) {
      return {
        name: '小微企业优惠叠加',
        code: 'small_profit',
        applicable: false,
        corpTax: 0,
        personalTax: 0,
        totalTax: 0,
        effectiveRate: 0,
        afterTaxAmount: 0,
        distributable: 0,
        risks: [{ level: 'danger', msg: '⛔ 不适用：企业不满足小微企业条件（利润>300万/从业>300人/资产>5000万），无法享受优惠' }],
        policyRef: '《财政部 税务总局关于进一步支持小微企业和个体工商户发展有关税费政策的公告》',
        applicableDesc: '年应纳税所得额≤300万、从业≤300人、资产≤5000万的小微企业',
        pros: '企业端税负大幅降低（5% vs 25%），政策稳定',
        cons: '有严格条件限制，超阈值后税率大幅跳升',
        difficulty: 2,
        riskLevel: 1
      };
    }

    var corpRate = DEFAULT_POLICY.smallProfitEffectiveRate;
    var corpTax = profit * corpRate;
    var afterCorpProfit = profit - corpTax;

    // 分红
    var shareDividend = Math.min(afterCorpProfit * ratio, distributable * ratio);
    var personalTax = shareDividend * policy.dividendTaxRate;

    var totalTax = corpTax * ratio + personalTax;
    var afterTax = shareDividend - personalTax;
    var effectiveRate = (afterTax + totalTax) > 0 ? totalTax / (afterTax + totalTax) : 0;

    // 对比标准税率的节税金额
    var standardCorpTax = profit * DEFAULT_POLICY.corpTaxRate;
    var standardAfterCorp = profit - standardCorpTax;
    var standardCorpTaxShare = standardCorpTax * ratio;
    var taxSaving = standardCorpTaxShare - corpTax * ratio;

    var risks = [];
    if (!isSmall) {
      risks.push({ level: 'danger', msg: '企业不满足小微企业条件（利润>300万/从业>300人/资产>5000万），无法享受优惠' });
    }
    if (profit > DEFAULT_POLICY.smallProfitThreshold * 0.9) {
      risks.push({ level: 'warning', msg: '利润接近300万临界点，注意控制利润规模，避免超过阈值后税率跳升' });
    }

    return {
      name: '小微企业优惠叠加',
      code: 'small_profit',
      applicable: true,
      corpTax: corpTax * ratio,
      personalTax: personalTax,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: shareDividend,
      taxSavingVsStandard: taxSaving,
      risks: risks,
      policyRef: '《财政部 税务总局关于进一步支持小微企业和个体工商户发展有关税费政策的公告》：年应纳税所得额≤300万，实际税率5%',
      applicableDesc: '年应纳税所得额≤300万、从业≤300人、资产≤5000万的小微企业',
      pros: '企业端税负大幅降低（5% vs 25%），政策稳定',
      cons: '有严格条件限制，超阈值后税率大幅跳升',
      difficulty: 2,
      riskLevel: 1
    };
  }

  /**
   * 路径7：合伙企业多层架构
   * 模型：通过合伙企业分配，先分后税，避免企业所得税
   */
  function calcPath7_Partnership(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);
    var isNaturalPerson = shareholder.type === 'natural';

    // 合伙企业不缴企业所得税，直接分配给合伙人
    var shareIncome = profit * ratio;

    // 自然人合伙人：按经营所得5级累进
    var personalTax = 0;
    if (isNaturalPerson) {
      personalTax = calcProgressiveTax(shareIncome, BUSINESS_TAX_TABLE);
    } else {
      // 法人合伙人：并入企业利润，缴25%企业所得税
      personalTax = shareIncome * DEFAULT_POLICY.corpTaxRate;
    }

    // 合伙企业层面的增值税（如有经营收入）
    var vat = 0;
    var surcharge = 0;
    // 简化：假设合伙企业为小规模纳税人
    if (profit <= DEFAULT_POLICY.smallTaxpayerThreshold) {
      vat = profit / (1 + policy.smallTaxpayerVatRate) * policy.smallTaxpayerVatRate;
      var surchargeRate = policy.surchargeHalfReduction ? 0.06 : 0.12;
      surcharge = vat * surchargeRate;
    }

    var totalTax = personalTax + vat + surcharge;
    var afterTax = shareIncome - totalTax;
    var effectiveRate = shareIncome > 0 ? totalTax / shareIncome : 0;

    // 对比直接分红的节税
    var directResult = calcPath1_DirectDividend(enterprise, shareholder, policy);
    var taxSaving = directResult.totalTax - totalTax;

    var risks = [];
    risks.push({ level: 'warning', msg: '合伙企业需有真实经营业务和合理商业目的' });
    if (shareIncome > 500000) {
      risks.push({ level: 'info', msg: '经营所得超50万部分税率35%，节税优势缩小' });
    }
    risks.push({ level: 'info', msg: '合伙企业无法享受亏损弥补、部分税收优惠等政策' });

    return {
      name: '合伙企业多层架构',
      code: 'partnership',
      applicable: true,
      corpTax: 0, // 合伙企业不缴企业所得税
      personalTax: personalTax + vat + surcharge,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: shareIncome,
      vat: vat,
      surcharge: surcharge,
      taxSavingVsDirect: taxSaving,
      risks: risks,
      policyRef: '《合伙企业法》第六条：合伙企业的生产经营所得和其他所得，按照国家有关规定，由合伙人分别缴纳所得税',
      applicableDesc: '已设立或计划设立合伙企业架构的企业',
      pros: '避免企业所得税层级，先分后税；自然人合伙人按经营所得计税',
      cons: '架构复杂，维护成本高；经营所得最高35%税率；需真实经营',
      difficulty: 4,
      riskLevel: 2
    };
  }

  /**
   * 路径8：股东合规借款筹划
   * 模型：公司以借款形式向股东提供资金，年末归还则不视为分红
   */
  function calcPath8_ShareholderLoan(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var distributable = getDistributable(enterprise);
    var loanAmount = Math.min(distributable * ratio, n(enterprise.loanAmount, distributable * ratio));

    // 企业所得税（利润不变，借款不是费用）
    var corpRate = getCorpTaxRate(enterprise);
    var corpTax = profit * corpRate;

    // 借款本身不产生个税（前提是年内归还）
    var personalTax = 0;
    var afterTax = loanAmount; // 全额到手
    var totalTax = corpTax * ratio; // 只有企业端税负

    // 计算综合税率（如果最终还是要分红，则需加上分红税）
    var afterCorpProfit = profit - corpTax;
    var eventualDividend = Math.min(afterCorpProfit * ratio, distributable * ratio);
    var eventualDividendTax = eventualDividend * policy.dividendTaxRate;

    // 场景A：借款年内归还，不还分红
    var scenarioA_tax = corpTax * ratio;
    var scenarioA_afterTax = loanAmount;
    var scenarioA_rate = loanAmount > 0 ? scenarioA_tax / (loanAmount + scenarioA_tax) : 0;

    // 场景B：借款不还，视同分红（税务风险）
    var scenarioB_tax = corpTax * ratio + eventualDividendTax;
    var scenarioB_afterTax = eventualDividend - eventualDividendTax;
    var scenarioB_rate = eventualDividend > 0 ? scenarioB_tax / (eventualDividend + eventualDividendTax) : 0;

    var effectiveRate = scenarioA_rate;

    var risks = [];
    risks.push({ level: 'danger', msg: '⚠️ 高风险：借款必须在纳税年度终了前归还，否则视同分红征收20%个税' });
    risks.push({ level: 'danger', msg: '⚠️ 国税发[2003]158号：个人投资者从借款纳税年度终了后未归还，视为分红' });
    risks.push({ level: 'warning', msg: '大额借款可能引起税务机关关注，需有合理商业理由' });
    risks.push({ level: 'info', msg: '此方案仅为短期资金周转，不适合作为长期分红替代方案' });

    return {
      name: '股东合规借款',
      code: 'shareholder_loan',
      applicable: true,
      corpTax: corpTax * ratio,
      personalTax: personalTax,
      totalTax: totalTax,
      effectiveRate: effectiveRate,
      afterTaxAmount: afterTax,
      distributable: loanAmount,
      scenarioA: { tax: scenarioA_tax, afterTax: scenarioA_afterTax, rate: scenarioA_rate },
      scenarioB: { tax: scenarioB_tax, afterTax: scenarioB_afterTax, rate: scenarioB_rate },
      risks: risks,
      policyRef: '《财政部 国家税务总局关于规范个人投资者个人所得税征收管理的通知》（财税[2003]158号）',
      applicableDesc: '仅用于短期资金周转，必须年末归还',
      pros: '短期无税负获得资金',
      cons: '风险极高，必须年内归还；不能作为长期分红替代方案',
      difficulty: 2,
      riskLevel: 4 // 高风险
    };
  }


  // ==================== 四点五、多路径组合叠加节税测算 ====================

  /**
   * 组合方案①：工资年终奖+合规费用抵扣组合
   * Step 1: 薪酬+年终奖拆分(Path2)扣减利润
   * Step 2: 剩余利润做合规费用抵扣(Path5)
   * Step 3: 最终剩余利润按直接分红(Path1)计税
   */
  function calcCombo1(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var salaryDeduction = n(comboInputs.salaryDeduction);
    var expenseDeduction = n(comboInputs.expenseDeduction);
    var corpRate = getCorpTaxRate(enterprise);
    var steps = [];
    var maxRisk = 1;
    var maxDiff = 1;

    // Step 1: 薪酬+年终奖优化
    var s1_profitBefore = profit;
    var s1_deduction = Math.min(salaryDeduction, profit * 0.5);
    var s1_profitAfter = profit - s1_deduction;
    // 计算薪酬个税（简化：用平均税率估算）
    var baseDeduction = policy.salaryAnnualDeduction;
    var specialDeductions = n(shareholder.specialDeductions);
    var salaryPart = s1_deduction * 0.6;
    var bonusPart = s1_deduction * 0.4;
    var salaryTaxable = Math.max(0, salaryPart - baseDeduction - specialDeductions);
    var s1_salaryTax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE);
    var s1_bonusTax = calcBonusTaxSeparate(bonusPart);
    var s1_tax = s1_salaryTax + s1_bonusTax;
    var s1_afterTax = s1_deduction - s1_tax;
    steps.push({
      stepName: '薪酬+年终奖优化',
      pathCode: 'salary_bonus',
      profitBefore: s1_profitBefore,
      profitAfter: s1_profitAfter,
      deductionAmount: s1_deduction,
      taxAmount: s1_tax,
      afterTaxIncome: s1_afterTax
    });
    maxRisk = Math.max(maxRisk, 1);
    maxDiff = Math.max(maxDiff, 2);

    // Step 2: 合规费用抵扣
    var s2_profitBefore = s1_profitAfter;
    var s2_deduction = Math.min(expenseDeduction, s1_profitAfter * 0.3);
    var s2_profitAfter = s1_profitAfter - s2_deduction;
    var s2_corpTaxSaved = s2_deduction * corpRate;
    var s2_tax = s2_corpTaxSaved * 0.1; // 费用抵扣的合规成本（如发票获取成本等）
    var s2_afterTax = s2_deduction + s2_corpTaxSaved - s2_tax;
    steps.push({
      stepName: '合规费用抵扣',
      pathCode: 'expense_deduction',
      profitBefore: s2_profitBefore,
      profitAfter: s2_profitAfter,
      deductionAmount: s2_deduction,
      taxAmount: s2_tax,
      afterTaxIncome: s2_afterTax
    });
    maxRisk = Math.max(maxRisk, 2);
    maxDiff = Math.max(maxDiff, 1);

    // Step 3: 剩余利润直接分红
    var s3_profitBefore = s2_profitAfter;
    var s3_corpTax = s2_profitAfter * corpRate;
    var s3_afterCorp = s2_profitAfter - s3_corpTax;
    var s3_dividend = s3_afterCorp * ratio;
    var s3_personalTax = s3_dividend * policy.dividendTaxRate;
    var s3_tax = s3_corpTax * ratio + s3_personalTax;
    var s3_afterTax = s3_dividend - s3_personalTax;
    steps.push({
      stepName: '剩余利润直接分红',
      pathCode: 'direct_dividend',
      profitBefore: s3_profitBefore,
      profitAfter: 0,
      deductionAmount: s3_dividend,
      taxAmount: s3_tax,
      afterTaxIncome: s3_afterTax
    });
    maxRisk = Math.max(maxRisk, 1);
    maxDiff = Math.max(maxDiff, 1);

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'warning', msg: '多路径叠加增加税务稽查风险，需确保各路径均有真实业务支撑' }
    ];
    if (salaryDeduction > profit * 0.4) risks.push({ level: 'warning', msg: '薪酬抵扣比例较高，需确保薪资水平与岗位匹配' });

    return {
      code: 'combo_1',
      name: '工资年终奖+合规费用抵扣组合',
      type: 'combination',
      applicable: salaryDeduction > 0 && expenseDeduction > 0,
      applicableDesc: '薪酬+费用双维度抵扣，适合有合理薪资空间和可列支费用的企业',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: steps[2].taxAmount * 0.5,
      personalTax: totalTax - steps[2].taxAmount * 0.5,
      riskLevel: Math.min(5, maxRisk + 1),
      risks: risks,
      difficulty: Math.min(5, maxDiff + 1),
      pros: '工资+费用双通道降低利润基数，分红税基显著缩小',
      cons: '需同时满足薪资合理性和费用合规性两个条件',
      policyRef: '综合《个人所得税法》《企业所得税法》第八条',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }

  /**
   * 组合方案②：薪酬抵扣+个体户外包抵扣组合
   * Step 1: 薪酬+年终奖拆分扣减
   * Step 2: 部分业务转个体户外包（核定征收10%利润率）
   * Step 3: 剩余利润直接分红
   */
  function calcCombo2(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var salaryDeduction = n(comboInputs.salaryDeduction);
    var outsourcingAmount = n(comboInputs.outsourcingAmount);
    var corpRate = getCorpTaxRate(enterprise);
    var steps = [];

    // Step 1: 薪酬优化
    var s1_deduction = Math.min(salaryDeduction, profit * 0.3);
    var s1_profitAfter = profit - s1_deduction;
    var baseDeduction = policy.salaryAnnualDeduction;
    var specialDeductions = n(shareholder.specialDeductions);
    var salaryPart = s1_deduction * 0.6;
    var bonusPart = s1_deduction * 0.4;
    var salaryTaxable = Math.max(0, salaryPart - baseDeduction - specialDeductions);
    var s1_tax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE) + calcBonusTaxSeparate(bonusPart);
    var s1_afterTax = s1_deduction - s1_tax;
    steps.push({
      stepName: '薪酬+年终奖优化',
      pathCode: 'salary_bonus',
      profitBefore: profit,
      profitAfter: s1_profitAfter,
      deductionAmount: s1_deduction,
      taxAmount: s1_tax,
      afterTaxIncome: s1_afterTax
    });

    // Step 2: 个体户外包（核定征收）- 外包金额不超过利润40%
    var maxOutsource = profit * 0.4;
    var s2_deduction = Math.min(outsourcingAmount, maxOutsource, s1_profitAfter * 0.5);
    var s2_profitAfter = s1_profitAfter - s2_deduction;
    var deemedProfitRate = policy.businessDeemedProfitRate || 0.10;
    var s2_taxableIncome = s2_deduction * deemedProfitRate;
    var s2_tax = calcProgressiveTax(s2_taxableIncome, BUSINESS_TAX_TABLE);
    // 加增值税
    var s2_vat = s2_deduction / 1.01 * 0.01;
    var s2_totalTax = s2_tax + s2_vat;
    var s2_afterTax = s2_deduction - s2_totalTax;
    steps.push({
      stepName: '个体户外包（核定征收）',
      pathCode: 'business_conversion',
      profitBefore: s1_profitAfter,
      profitAfter: s2_profitAfter,
      deductionAmount: s2_deduction,
      taxAmount: s2_totalTax,
      afterTaxIncome: s2_afterTax
    });

    // Step 3: 剩余利润直接分红
    var s3_corpTax = s2_profitAfter * corpRate;
    var s3_afterCorp = s2_profitAfter - s3_corpTax;
    var s3_dividend = s3_afterCorp * ratio;
    var s3_personalTax = s3_dividend * policy.dividendTaxRate;
    var s3_tax = s3_corpTax * ratio + s3_personalTax;
    var s3_afterTax = s3_dividend - s3_personalTax;
    steps.push({
      stepName: '剩余利润直接分红',
      pathCode: 'direct_dividend',
      profitBefore: s2_profitAfter,
      profitAfter: 0,
      deductionAmount: s3_dividend,
      taxAmount: s3_tax,
      afterTaxIncome: s3_afterTax
    });

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'warning', msg: '薪酬+外包双路径叠加，需确保业务真实性' },
      { level: 'warning', msg: '个体户外包需有真实业务合同和交付成果' }
    ];
    if (outsourcingAmount > maxOutsource) risks.push({ level: 'danger', msg: '外包金额超过利润40%合规上限，存在税务稽查高风险' });

    return {
      code: 'combo_2',
      name: '薪酬抵扣+个体户外包抵扣组合',
      type: 'combination',
      applicable: salaryDeduction > 0 && outsourcingAmount > 0,
      applicableDesc: '薪酬+外包双通道，适合有大量可外包业务的企业',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: steps[2].taxAmount * 0.4,
      personalTax: totalTax - steps[2].taxAmount * 0.4,
      riskLevel: Math.min(5, 3 + 1),
      risks: risks,
      difficulty: Math.min(5, 4 + 1),
      pros: '外包核定征收税负极低，叠加薪酬优化效果显著',
      cons: '外包需真实业务支撑，架构搭建成本高',
      policyRef: '综合《个人所得税法》经营所得+核定征收政策',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }

  /**
   * 组合方案③：费用抵扣+法人股东递延分红组合
   * Step 1: 合规费用抵扣
   * Step 2: 法人股东架构递延
   * Step 3: 仅分配自然人股东部分
   */
  function calcCombo3(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var expenseDeduction = n(comboInputs.expenseDeduction);
    var corpRate = getCorpTaxRate(enterprise);
    var steps = [];
    var isNaturalPerson = shareholder.type === 'natural' || shareholder.type === 'individual';

    // 适用条件：需有法人股东且持股≥30%（这里简化为允许设置）
    var hasCorporateShareholder = shareholder.type === 'corporate' || shareholder.type === 'corporation';
    var corporateRatio = hasCorporateShareholder ? Math.max(0.3, 1 - ratio) : 0;

    // Step 1: 合规费用抵扣
    var s1_deduction = Math.min(expenseDeduction, profit * 0.3);
    var s1_profitAfter = profit - s1_deduction;
    var s1_corpTaxSaved = s1_deduction * corpRate;
    var s1_tax = s1_corpTaxSaved * 0.05;
    var s1_afterTax = s1_deduction + s1_corpTaxSaved - s1_tax;
    steps.push({
      stepName: '合规费用抵扣',
      pathCode: 'expense_deduction',
      profitBefore: profit,
      profitAfter: s1_profitAfter,
      deductionAmount: s1_deduction,
      taxAmount: s1_tax,
      afterTaxIncome: s1_afterTax
    });

    // Step 2: 法人股东部分递延（暂不分红）
    var s2_corpTax = s1_profitAfter * corpRate;
    var s2_afterCorp = s1_profitAfter - s2_corpTax;
    var s2_corporatePortion = s2_afterCorp * corporateRatio;
    var s2_deferred = s2_corporatePortion; // 递延部分
    var s2_tax = 0; // 递延部分本期不纳税
    var s2_afterTax = 0; // 递延，本期不到手
    steps.push({
      stepName: '法人股东递延分红',
      pathCode: 'corporate_deferred',
      profitBefore: s1_profitAfter,
      profitAfter: s1_profitAfter,
      deductionAmount: s2_deferred,
      taxAmount: s2_tax,
      afterTaxIncome: s2_afterTax
    });

    // Step 3: 自然人股东部分按分红计税
    var s3_naturalPortion = s2_afterCorp * ratio;
    var s3_personalTax = s3_naturalPortion * policy.dividendTaxRate;
    var s3_tax = s2_corpTax * ratio + s3_personalTax;
    var s3_afterTax = s3_naturalPortion - s3_personalTax;
    steps.push({
      stepName: '自然人股东分红',
      pathCode: 'direct_dividend',
      profitBefore: s2_afterCorp,
      profitAfter: 0,
      deductionAmount: s3_naturalPortion,
      taxAmount: s3_tax,
      afterTaxIncome: s3_afterTax
    });

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'warning', msg: '递延分红需有合理的商业理由，避免被认定为避税' },
      { level: 'info', msg: '法人股东持股满12个月后分红免税' }
    ];

    return {
      code: 'combo_3',
      name: '费用抵扣+法人股东递延分红组合',
      type: 'combination',
      applicable: expenseDeduction > 0,
      applicableDesc: '存在法人股东架构，可通过递延降低当期税负',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: steps[2].corpTax || s2_corpTax * ratio,
      personalTax: totalTax - (s2_corpTax * ratio),
      riskLevel: Math.min(5, 2 + 1),
      risks: risks,
      difficulty: Math.min(5, 3 + 1),
      pros: '递延分红有效降低当期税负，法人股东免税分红叠加',
      cons: '需要法人股东架构，资金在控股公司层面流动性受限',
      policyRef: '《企业所得税法》第二十六条+《企业所得税法》第八条',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }

  /**
   * 组合方案④：三层重度组合：薪酬+个独外包+合伙企业架构
   * Step 1: 薪酬+年终奖优化
   * Step 2: 部分业务转个独外包（核定征收）
   * Step 3: 剩余利润通过合伙企业架构分配
   * Step 4: 合伙企业层面经营所得5级累进
   */
  function calcCombo4(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var salaryDeduction = n(comboInputs.salaryDeduction);
    var outsourcingAmount = n(comboInputs.outsourcingAmount);
    var steps = [];

    // Step 1: 薪酬+年终奖优化
    var s1_deduction = Math.min(salaryDeduction, profit * 0.25);
    var s1_profitAfter = profit - s1_deduction;
    var baseDeduction = policy.salaryAnnualDeduction;
    var specialDeductions = n(shareholder.specialDeductions);
    var salaryPart = s1_deduction * 0.6;
    var bonusPart = s1_deduction * 0.4;
    var salaryTaxable = Math.max(0, salaryPart - baseDeduction - specialDeductions);
    var s1_tax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE) + calcBonusTaxSeparate(bonusPart);
    var s1_afterTax = s1_deduction - s1_tax;
    steps.push({
      stepName: '薪酬+年终奖优化',
      pathCode: 'salary_bonus',
      profitBefore: profit,
      profitAfter: s1_profitAfter,
      deductionAmount: s1_deduction,
      taxAmount: s1_tax,
      afterTaxIncome: s1_afterTax
    });

    // Step 2: 个独外包（核定征收）
    var maxOutsource = profit * 0.4;
    var s2_deduction = Math.min(outsourcingAmount, maxOutsource, s1_profitAfter * 0.4);
    var s2_profitAfter = s1_profitAfter - s2_deduction;
    var deemedProfitRate = policy.businessDeemedProfitRate || 0.10;
    var s2_taxableIncome = s2_deduction * deemedProfitRate;
    var s2_tax = calcProgressiveTax(s2_taxableIncome, BUSINESS_TAX_TABLE);
    var s2_vat = s2_deduction / 1.01 * 0.01;
    var s2_totalTax = s2_tax + s2_vat;
    var s2_afterTax = s2_deduction - s2_totalTax;
    steps.push({
      stepName: '个独外包（核定征收）',
      pathCode: 'business_conversion',
      profitBefore: s1_profitAfter,
      profitAfter: s2_profitAfter,
      deductionAmount: s2_deduction,
      taxAmount: s2_totalTax,
      afterTaxIncome: s2_afterTax
    });

    // Step 3: 合伙企业架构分配（先分后税，避免企业所得税）
    var s3_income = s2_profitAfter * ratio;
    var s3_tax = calcProgressiveTax(s3_income, BUSINESS_TAX_TABLE);
    // 增值税（小规模）
    var s3_vat = s2_profitAfter / 1.01 * 0.01;
    var s3_surchargeRate = policy.surchargeHalfReduction ? 0.06 : 0.12;
    var s3_surcharge = s3_vat * s3_surchargeRate;
    var s3_totalTax = s3_tax + s3_vat + s3_surcharge;
    var s3_afterTax = s3_income - s3_totalTax;
    steps.push({
      stepName: '合伙企业架构分配',
      pathCode: 'partnership',
      profitBefore: s2_profitAfter,
      profitAfter: 0,
      deductionAmount: s3_income,
      taxAmount: s3_totalTax,
      afterTaxIncome: s3_afterTax
    });

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'danger', msg: '三层架构叠加，税务稽查风险极高' },
      { level: 'danger', msg: '需确保每层架构均有真实业务支撑和合理商业目的' },
      { level: 'warning', msg: '多层架构维护成本高，需要专业财税团队支持' }
    ];

    return {
      code: 'combo_4',
      name: '薪酬+个独外包+合伙企业三层组合',
      type: 'combination',
      applicable: salaryDeduction > 0 && outsourcingAmount > 0,
      applicableDesc: '重度筹划方案，适合利润规模大、有多层架构的企业',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: 0,
      personalTax: totalTax,
      riskLevel: Math.min(5, 4 + 1),
      risks: risks,
      difficulty: Math.min(5, 4 + 1),
      pros: '三层叠加节税效果最优，综合税负可降至极低',
      cons: '架构极其复杂，维护成本高，税务风险极高',
      policyRef: '综合《个人所得税法》《合伙企业法》+核定征收政策',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }

  /**
   * 组合方案⑤：年终奖单独计税+费用抵扣+借款递延组合
   * Step 1: 年终奖单独计税优化
   * Step 2: 合规费用抵扣
   * Step 3: 部分利润通过股东借款递延
   */
  function calcCombo5(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var salaryDeduction = n(comboInputs.salaryDeduction);
    var expenseDeduction = n(comboInputs.expenseDeduction);
    var corpRate = getCorpTaxRate(enterprise);
    var steps = [];

    // Step 1: 年终奖单独计税优化
    var s1_deduction = Math.min(salaryDeduction, profit * 0.3);
    var s1_profitAfter = profit - s1_deduction;
    // 全部走年终奖单独计税模式
    var s1_bonusTax = calcBonusTaxSeparate(s1_deduction);
    var s1_tax = s1_bonusTax;
    var s1_afterTax = s1_deduction - s1_tax;
    steps.push({
      stepName: '年终奖单独计税优化',
      pathCode: 'salary_bonus_separate',
      profitBefore: profit,
      profitAfter: s1_profitAfter,
      deductionAmount: s1_deduction,
      taxAmount: s1_tax,
      afterTaxIncome: s1_afterTax
    });

    // Step 2: 合规费用抵扣
    var s2_deduction = Math.min(expenseDeduction, s1_profitAfter * 0.3);
    var s2_profitAfter = s1_profitAfter - s2_deduction;
    var s2_corpTaxSaved = s2_deduction * corpRate;
    var s2_tax = s2_corpTaxSaved * 0.05;
    var s2_afterTax = s2_deduction + s2_corpTaxSaved - s2_tax;
    steps.push({
      stepName: '合规费用抵扣',
      pathCode: 'expense_deduction',
      profitBefore: s1_profitAfter,
      profitAfter: s2_profitAfter,
      deductionAmount: s2_deduction,
      taxAmount: s2_tax,
      afterTaxIncome: s2_afterTax
    });

    // Step 3: 股东借款递延（不超过税后利润30%）
    var s3_afterCorp = s2_profitAfter - s2_profitAfter * corpRate;
    var s3_maxLoan = s3_afterCorp * ratio * 0.3;
    var s3_loanAmount = s3_maxLoan;
    // 借款本身不产生个税（年内归还前提下）
    var s3_corpTax = s2_profitAfter * corpRate;
    var s3_tax = s3_corpTax * ratio;
    var s3_afterTax = s3_loanAmount;
    steps.push({
      stepName: '股东借款递延',
      pathCode: 'shareholder_loan',
      profitBefore: s2_profitAfter,
      profitAfter: s2_profitAfter - s3_loanAmount,
      deductionAmount: s3_loanAmount,
      taxAmount: s3_tax,
      afterTaxIncome: s3_afterTax
    });

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'warning', msg: '借款必须在纳税年度终了前归还，否则视同分红' },
      { level: 'warning', msg: '多路径叠加增加稽查风险' }
    ];

    return {
      code: 'combo_5',
      name: '年终奖+费用抵扣+借款递延组合',
      type: 'combination',
      applicable: salaryDeduction > 0 && expenseDeduction > 0,
      applicableDesc: '年终奖+费用+借款三通道，适合短期资金周转需求',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: steps[2].taxAmount * 0.5,
      personalTax: totalTax - steps[2].taxAmount * 0.5,
      riskLevel: Math.min(5, 3 + 1),
      risks: risks,
      difficulty: Math.min(5, 3 + 1),
      pros: '三通道叠加，当期到手金额最大化',
      cons: '借款需年内归还，操作窗口期短；多路径叠加风险较高',
      policyRef: '综合《个人所得税法》年终奖政策+财税[2003]158号',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }

  /**
   * 组合方案⑥：小微优惠全额叠加多层扣除组合
   * Step 1: 适用小微企业5%优惠税率
   * Step 2: 薪酬+年终奖优化
   * Step 3: 合规费用抵扣
   * Step 4: 剩余利润按小微税率缴企业所得税后分红
   */
  function calcCombo6(enterprise, shareholder, policy, comboInputs) {
    policy = policy || DEFAULT_POLICY;
    var profit = n(enterprise.profit);
    var ratio = n(shareholder.ratio, 1);
    var salaryDeduction = n(comboInputs.salaryDeduction);
    var expenseDeduction = n(comboInputs.expenseDeduction);
    var steps = [];

    // 适用条件：必须是小型微利企业（利润≤300万）
    var isSmall = isSmallProfitEnterprise(enterprise);
    var smallCorpRate = DEFAULT_POLICY.smallProfitEffectiveRate; // 5%

    if (!isSmall) {
      return {
        code: 'combo_6',
        name: '小微优惠全额叠加多层扣除组合',
        type: 'combination',
        applicable: false,
        applicableDesc: '不适用于非小微企业（利润>300万）',
        steps: [],
        totalTax: 0,
        afterTaxAmount: 0,
        effectiveRate: 0,
        totalDeduction: 0,
        corpTax: 0,
        personalTax: 0,
        riskLevel: 1,
        risks: [{ level: 'danger', msg: '不适用于非小微企业' }],
        difficulty: 3,
        pros: '',
        cons: '',
        policyRef: '',
        isBest: false,
        isRecommended: false,
        compositeScore: 0
      };
    }

    // Step 1: 小微优惠税率适用（企业端从25%降至5%）
    var standardCorpTax = profit * DEFAULT_POLICY.corpTaxRate;
    var smallCorpTax = profit * smallCorpRate;
    var s1_taxSaving = standardCorpTax - smallCorpTax;
    steps.push({
      stepName: '小微企业优惠税率',
      pathCode: 'small_profit',
      profitBefore: profit,
      profitAfter: profit,
      deductionAmount: 0,
      taxAmount: smallCorpTax * ratio,
      afterTaxIncome: s1_taxSaving * ratio
    });

    // Step 2: 薪酬+年终奖优化
    var s2_deduction = Math.min(salaryDeduction, profit * 0.3);
    var s2_profitAfter = profit - s2_deduction;
    var baseDeduction = policy.salaryAnnualDeduction;
    var specialDeductions = n(shareholder.specialDeductions);
    var salaryPart = s2_deduction * 0.6;
    var bonusPart = s2_deduction * 0.4;
    var salaryTaxable = Math.max(0, salaryPart - baseDeduction - specialDeductions);
    var s2_tax = calcProgressiveTax(salaryTaxable, SALARY_TAX_TABLE) + calcBonusTaxSeparate(bonusPart);
    var s2_afterTax = s2_deduction - s2_tax;
    steps.push({
      stepName: '薪酬+年终奖优化',
      pathCode: 'salary_bonus',
      profitBefore: profit,
      profitAfter: s2_profitAfter,
      deductionAmount: s2_deduction,
      taxAmount: s2_tax,
      afterTaxIncome: s2_afterTax
    });

    // Step 3: 合规费用抵扣
    var s3_deduction = Math.min(expenseDeduction, s2_profitAfter * 0.3);
    var s3_profitAfter = s2_profitAfter - s3_deduction;
    var s3_tax = s3_deduction * smallCorpRate * 0.05;
    var s3_afterTax = s3_deduction + s3_deduction * smallCorpRate - s3_tax;
    steps.push({
      stepName: '合规费用抵扣',
      pathCode: 'expense_deduction',
      profitBefore: s2_profitAfter,
      profitAfter: s3_profitAfter,
      deductionAmount: s3_deduction,
      taxAmount: s3_tax,
      afterTaxIncome: s3_afterTax
    });

    // Step 4: 剩余利润按小微5%缴企业所得税后分红
    var s4_corpTax = s3_profitAfter * smallCorpRate;
    var s4_afterCorp = s3_profitAfter - s4_corpTax;
    var s4_dividend = s4_afterCorp * ratio;
    var s4_personalTax = s4_dividend * policy.dividendTaxRate;
    var s4_tax = s4_corpTax * ratio + s4_personalTax;
    var s4_afterTax = s4_dividend - s4_personalTax;
    steps.push({
      stepName: '小微企业分红',
      pathCode: 'small_profit_dividend',
      profitBefore: s3_profitAfter,
      profitAfter: 0,
      deductionAmount: s4_dividend,
      taxAmount: s4_tax,
      afterTaxIncome: s4_afterTax
    });

    var totalTax = steps[0].taxAmount + steps[1].taxAmount + steps[2].taxAmount + steps[3].taxAmount;
    var totalAfterTax = steps[0].afterTaxIncome + steps[1].afterTaxIncome + steps[2].afterTaxIncome + steps[3].afterTaxIncome;
    var totalDeduction = steps[0].deductionAmount + steps[1].deductionAmount + steps[2].deductionAmount + steps[3].deductionAmount;
    var effectiveRate = profit > 0 ? totalTax / profit : 0;

    var risks = [
      { level: 'info', msg: '小微企业优惠叠加，合规性强' },
      { level: 'warning', msg: '利润接近300万临界点需注意控制规模' }
    ];

    return {
      code: 'combo_6',
      name: '小微优惠全额叠加多层扣除组合',
      type: 'combination',
      applicable: true,
      applicableDesc: '适用于小微企业，薪酬+费用+小微税率三重叠加',
      steps: steps,
      totalTax: totalTax,
      afterTaxAmount: totalAfterTax,
      effectiveRate: effectiveRate,
      totalDeduction: totalDeduction,
      corpTax: steps[0].taxAmount + steps[3].taxAmount * 0.3,
      personalTax: totalTax - steps[0].taxAmount - steps[3].taxAmount * 0.3,
      riskLevel: Math.min(5, 2 + 1),
      risks: risks,
      difficulty: Math.min(5, 2 + 1),
      pros: '小微5%税率+多层扣除，合规性最强，综合税负最低',
      cons: '仅限小微企业使用，利润超300万后税率跳升至25%',
      policyRef: '综合小微企业优惠政策+《个人所得税法》+《企业所得税法》',
      isBest: false,
      isRecommended: false,
      compositeScore: 0
    };
  }


  // ==================== 五、最优方案筛选系统 ====================

  /**
   * 对所有路径测算结果进行排序和筛选
   */
  function rankResults(results, options) {
    options = options || {};
    var sortBy = options.sortBy || 'effectiveRate'; // effectiveRate | afterTaxAmount | riskLevel | difficulty

    // 第一步：过滤掉不适用的路径
    var valid = results.filter(function(r) {
      return r && r.applicable !== false;
    });

    // 按税率排序（找最优方案用）
    valid.sort(function(a, b) {
      if (sortBy === 'effectiveRate') {
        return a.effectiveRate - b.effectiveRate;
      } else if (sortBy === 'afterTaxAmount') {
        return b.afterTaxAmount - a.afterTaxAmount;
      } else if (sortBy === 'riskLevel') {
        return a.riskLevel - b.riskLevel;
      } else if (sortBy === 'difficulty') {
        return a.difficulty - b.difficulty;
      }
      return 0;
    });

    // 标记最优方案（税率最低，仅对适用路径）
    if (valid.length > 0) {
      valid[0].isBest = true;
    }

    // 综合评分：税率50% + 风险25% + 难度25%（加大税率权重）
    valid.forEach(function(r, idx) {
      var taxScore = (1 - r.effectiveRate) * 50;
      var riskScore = (5 - r.riskLevel) / 5 * 25;
      var diffScore = (5 - r.difficulty) / 5 * 25;
      r.compositeScore = Math.round((taxScore + riskScore + diffScore) * 100) / 100;
      r.rank = idx + 1;
    });

    // 按综合评分重新排序（推荐方案）
    valid.sort(function(a, b) { return b.compositeScore - a.compositeScore; });
    if (valid.length > 0) {
      valid[0].isRecommended = true;
    }

    return valid;
  }

  // ==================== 六、合规风控校验 ====================

  /**
   * 全局合规校验
   */
  function validateCompliance(enterprise, shareholder, policy) {
    policy = policy || DEFAULT_POLICY;
    var warnings = [];
    var profit = n(enterprise.profit);

    // 1. 小微企业临界点预警
    if (profit > DEFAULT_POLICY.smallProfitThreshold * 0.9 && profit <= DEFAULT_POLICY.smallProfitThreshold * 1.1) {
      warnings.push({
        level: 'warning',
        msg: '企业利润接近小微企业300万临界点，超过后税率将从5%跳升至25%，请谨慎规划',
        ref: '小型微利企业认定标准'
      });
    }

    // 2. 股东类型与路径匹配校验
    if (shareholder.type === 'natural') {
      // 自然人股东无法使用法人免税分红
    } else if (shareholder.type === 'corporate') {
      if (n(shareholder.holdingMonths) < DEFAULT_POLICY.residentDividendExemptMonths) {
        warnings.push({
          level: 'info',
          msg: '法人股东持股未满12个月，暂时无法享受免税分红优惠',
          ref: '《企业所得税法》第二十六条'
        });
      }
    }

    // 3. 分红金额合理性校验
    var distributable = getDistributable(enterprise);
    if (distributable > profit * 1.5) {
      warnings.push({
        level: 'warning',
        msg: '可分配利润超过当年利润的150%，可能存在累积利润分配，注意资金来源说明',
        ref: ''
      });
    }

    // 4. 薪资合理性校验（如果使用了薪酬拆分路径）
    // 此校验在路径2中完成

    return warnings;
  }

  // ==================== 七、主测算入口 ====================

  /**
   * 执行全部8大路径测算
   * @param {Object} enterprise - 企业数据
   * @param {Object} shareholder - 股东信息
   * @param {Object} [policy] - 政策参数（可选，默认使用2026年政策）
   * @returns {Object} 测算结果
   */
  function calculate(enterprise, shareholder, policy, options) {
    policy = policy || DEFAULT_POLICY;
    options = options || {};

    // 输入校验
    if (!enterprise || !shareholder) {
      throw new Error('缺少企业数据或股东信息');
    }
    if (n(enterprise.profit) <= 0) {
      throw new Error('企业税前利润必须大于0');
    }
    if (n(shareholder.ratio) <= 0 || n(shareholder.ratio) > 1) {
      throw new Error('持股比例必须在0-1之间');
    }

    // 全局合规校验
    var globalWarnings = validateCompliance(enterprise, shareholder, policy);

    // 执行8大路径
    var results = [
      calcPath1_DirectDividend(enterprise, shareholder, policy),
      calcPath2_SalaryBonus(enterprise, shareholder, policy),
      calcPath3_CorporateShareholder(enterprise, shareholder, policy),
      calcPath4_BusinessConversion(enterprise, shareholder, policy),
      calcPath5_ExpenseDeduction(enterprise, shareholder, policy),
      calcPath6_SmallProfit(enterprise, shareholder, policy),
      calcPath7_Partnership(enterprise, shareholder, policy),
      calcPath8_ShareholderLoan(enterprise, shareholder, policy)
    ];

    // 组合筹划方案
    if (options.enableCombination && options.comboInputs) {
      var comboResults = [
        calcCombo1(enterprise, shareholder, policy, options.comboInputs),
        calcCombo2(enterprise, shareholder, policy, options.comboInputs),
        calcCombo3(enterprise, shareholder, policy, options.comboInputs),
        calcCombo4(enterprise, shareholder, policy, options.comboInputs),
        calcCombo5(enterprise, shareholder, policy, options.comboInputs),
        calcCombo6(enterprise, shareholder, policy, options.comboInputs)
      ];
      results = results.concat(comboResults);
    }

    // 智能排序（rankResults 内部已过滤 applicable===false 的路径）
    var ranked = rankResults(results);

    // 基础数据
    var summary = {
      profit: n(enterprise.profit),
      ratio: n(shareholder.ratio),
      shareholderType: shareholder.type,
      isSmallProfit: isSmallProfitEnterprise(enterprise),
      corpTaxRate: getCorpTaxRate(enterprise),
      totalPaths: results.length,
      applicablePaths: ranked.length,
      timestamp: new Date().toISOString()
    };

    // 最优方案摘要（ranked 已过滤不适用路径）
    // 注意：ranked 按综合评分排序，isBest 标记的是税率最低的，不一定是 ranked[0]
    var best = null, worst = null;
    for (var i = 0; i < ranked.length; i++) {
      if (ranked[i].isBest && !best) best = ranked[i];
      if (!worst || ranked[i].effectiveRate > worst.effectiveRate) worst = ranked[i];
    }
    if (!best) best = ranked[0] || null;
    var optimizationSummary = {
      bestPath: best ? best.name : '无',
      bestRate: best ? best.effectiveRate : 0,
      bestAfterTax: best ? best.afterTaxAmount : 0,
      worstPath: worst ? worst.name : '无',
      worstRate: worst ? worst.effectiveRate : 0,
      taxSaving: (best && worst) ? Math.max(0, worst.totalTax - best.totalTax) : 0,
      taxSavingRate: (best && worst && worst.totalTax > 0)
        ? Math.max(0, (worst.totalTax - best.totalTax) / worst.totalTax) : 0
    };

    return {
      summary: summary,
      globalWarnings: globalWarnings,
      results: ranked,
      optimization: optimizationSummary,
      policyVersion: '2026-v1',
      disclaimer: '本测算结果仅供财税筹划参考，不构成税务执法依据。具体方案请咨询专业税务师。'
    };
  }

  // ==================== 八、工具导出 ====================

  /**
   * 获取当前政策参数
   */
  function getPolicy() {
    return Object.assign({}, DEFAULT_POLICY);
  }

  /**
   * 更新政策参数（用于政策更新功能）
   */
  function updatePolicy(updates) {
    Object.assign(DEFAULT_POLICY, updates);
    return DEFAULT_POLICY;
  }

  /**
   * 重置为默认政策
   */
  function resetPolicy() {
    // 重新初始化
    var defaults = {
      corpTaxRate: 0.25,
      smallProfitThreshold: 3000000,
      smallProfitEffectiveRate: 0.05,
      dividendTaxRate: 0.20,
      salaryAnnualDeduction: 60000,
      smallTaxpayerVatRate: 0.01,
      smallTaxpayerThreshold: 10000000,
      vatHalfReduction: true,
      surchargeHalfReduction: true,
      smallProfitEmployeeLimit: 300,
      smallProfitAssetLimit: 50000000,
      residentDividendExemptMonths: 12,
      businessDeemedProfitRate: 0.10
    };
    Object.assign(DEFAULT_POLICY, defaults);
    return DEFAULT_POLICY;
  }

  // ==================== 模块导出 ====================

  var TaxEngine = {
    version: '2.0.0',
    // 主入口
    calculate: calculate,
    // 组合方案计算
    combos: {
      combo1: calcCombo1,
      combo2: calcCombo2,
      combo3: calcCombo3,
      combo4: calcCombo4,
      combo5: calcCombo5,
      combo6: calcCombo6
    },
    // 单路径计算（供高级用户单独调用）
    paths: {
      directDividend: calcPath1_DirectDividend,
      salaryBonus: calcPath2_SalaryBonus,
      corporateShareholder: calcPath3_CorporateShareholder,
      businessConversion: calcPath4_BusinessConversion,
      expenseDeduction: calcPath5_ExpenseDeduction,
      smallProfit: calcPath6_SmallProfit,
      partnership: calcPath7_Partnership,
      shareholderLoan: calcPath8_ShareholderLoan
    },
    // 政策管理
    getPolicy: getPolicy,
    updatePolicy: updatePolicy,
    resetPolicy: resetPolicy,
    // 工具函数
    validateCompliance: validateCompliance,
    rankResults: rankResults,
    // 常量
    SALARY_TAX_TABLE: SALARY_TAX_TABLE,
    BONUS_TAX_TABLE: BONUS_TAX_TABLE,
    BUSINESS_TAX_TABLE: BUSINESS_TAX_TABLE,
    DEFAULT_POLICY: DEFAULT_POLICY
  };

  // 支持浏览器和Node.js
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TaxEngine;
  }
  if (typeof root !== 'undefined') {
    root.TaxEngine = TaxEngine;
  }

})(typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : this);
