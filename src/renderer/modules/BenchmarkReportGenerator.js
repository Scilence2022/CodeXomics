/**
 * Benchmark Report Generator - Generate comprehensive reports from benchmark results
 */
class BenchmarkReportGenerator {
  constructor() {
    this.reportTemplates = {
      executive: 'executive_summary',
      detailed: 'detailed_analysis',
      technical: 'technical_deep_dive',
      comparative: 'comparative_analysis',
    };
  }

  getDefaultSuiteStats() {
    return {
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      successRate: 0,
      scoreStats: {
        percentage: {
          mean: 0,
          standardDeviation: 0,
        },
      },
      performanceStats: {
        duration: {
          mean: 0,
          standardDeviation: 0,
        },
      },
      dynamicToolsAnalysis: {
        available: false,
        selectedToolCount: { mean: 0 },
        tokenSavings: { total: 0, mean: 0 },
        averageEstimatedPercentSaved: 0,
        perPrompt: [],
      },
      errorAnalysis: {
        errorRate: 0,
      },
    };
  }

  getSuiteStats(suiteResult) {
    const defaults = this.getDefaultSuiteStats();
    const stats = suiteResult?.stats || {};
    const mergedStats = {
      ...defaults,
      ...stats,
      scoreStats: {
        ...defaults.scoreStats,
        ...(stats.scoreStats || {}),
        percentage: {
          ...defaults.scoreStats.percentage,
          ...(stats.scoreStats?.percentage || {}),
        },
      },
      performanceStats: {
        ...defaults.performanceStats,
        ...(stats.performanceStats || {}),
        duration: {
          ...defaults.performanceStats.duration,
          ...(stats.performanceStats?.duration || {}),
        },
      },
      dynamicToolsAnalysis: {
        ...defaults.dynamicToolsAnalysis,
        ...(stats.dynamicToolsAnalysis || {}),
        selectedToolCount: {
          ...defaults.dynamicToolsAnalysis.selectedToolCount,
          ...(stats.dynamicToolsAnalysis?.selectedToolCount || {}),
        },
        tokenSavings: {
          ...defaults.dynamicToolsAnalysis.tokenSavings,
          ...(stats.dynamicToolsAnalysis?.tokenSavings || {}),
        },
      },
      errorAnalysis: {
        ...defaults.errorAnalysis,
        ...(stats.errorAnalysis || {}),
      },
    };

    if (suiteResult?.error && mergedStats.totalTests === 0) {
      mergedStats.errorAnalysis.errorRate = 100;
    }

    return mergedStats;
  }

  /**
   * Generate comprehensive report
   */
  generateReport(benchmarkResults, options = {}) {
    options.type || 'detailed';
    const includeCharts = options.includeCharts !== false;
    const includeRawData = options.includeRawData === true;
    const includeLLMInteractions = options.includeLLMInteractions !== false; // Default to true
    const llmInteractionsFailedOnly = options.llmInteractionsFailedOnly === true;

    const report = {
      metadata: this.generateMetadata(benchmarkResults, options),
      executiveSummary: this.generateExecutiveSummary(benchmarkResults),
      detailedAnalysis: this.generateDetailedAnalysis(benchmarkResults),
      statisticalAnalysis: this.generateStatisticalAnalysis(benchmarkResults),
      performanceAnalysis: this.generatePerformanceAnalysis(benchmarkResults),
      errorAnalysis: this.generateErrorAnalysis(benchmarkResults),
      recommendations: this.generateRecommendations(benchmarkResults),
      appendices: this.generateAppendices(benchmarkResults, includeRawData),
    };

    // CRITICAL ENHANCEMENT: Add comprehensive LLM interaction analysis
    if (includeLLMInteractions) {
      const llmInteractionOptions = { failedOnly: llmInteractionsFailedOnly };
      report.llmInteractionAnalysis = this.generateLLMInteractionAnalysis(benchmarkResults, llmInteractionOptions);
      report.conversationFlows = this.generateConversationFlows(benchmarkResults, llmInteractionOptions);
      report.promptAnalysis = this.generatePromptAnalysis(benchmarkResults, llmInteractionOptions);
      report.responsePatterns = this.generateResponsePatterns(benchmarkResults, llmInteractionOptions);
    }

    if (includeCharts) {
      report.charts = this.generateChartData(benchmarkResults);
    }

    return report;
  }

  escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  safeISOString(timestamp) {
    if (timestamp === undefined || timestamp === null || timestamp === '') return '';
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  }

  /**
   * Generate report metadata
   */
  generateMetadata(benchmarkResults, options) {
    return {
      reportTitle: 'CodeXomics Benchmark Report',
      generatedAt: new Date().toISOString(),
      generatedBy: 'CodeXomics Benchmark Framework',
      version: '1.0.0',
      harness: benchmarkResults.harness || { harness_mode: 'unknown' },
      benchmarkSession: {
        startTime: this.safeISOString(benchmarkResults.startTime),
        endTime: this.safeISOString(benchmarkResults.endTime),
        duration: this.formatDuration(benchmarkResults.duration || 0),
        totalTests: benchmarkResults.overallStats?.totalTests || 0,
        totalSuites: benchmarkResults.overallStats?.totalSuites || 0,
      },
      options: options,
      systemInfo: this.getSystemInfo(),
    };
  }

  /**
   * Generate executive summary
   */
  generateExecutiveSummary(benchmarkResults) {
    const stats = benchmarkResults.overallStats;

    return {
      keyFindings: [
        `Overall success rate: ${stats.overallSuccessRate.toFixed(1)}%`,
        `${stats.passedTests}/${stats.totalTests} tests passed`,
        `Average score: ${stats.scoreStats.percentage.mean.toFixed(1)}%`,
        `Total execution time: ${this.formatDuration(benchmarkResults.duration)}`,
        `Error rate: ${stats.errorAnalysis.errorRate.toFixed(1)}%`,
        ...this.generateDynamicToolsKeyFindings(stats.dynamicToolsAnalysis),
      ],
      performanceHighlights: this.extractPerformanceHighlights(stats),
      qualityAssessment: this.assessOverallQuality(stats),
      criticalIssues: this.identifyCriticalIssues(stats),
      recommendations: this.getTopRecommendations(stats),
    };
  }

  generateDynamicToolsKeyFindings(dynamicToolsAnalysis) {
    if (!dynamicToolsAnalysis?.available) {
      return [];
    }

    const averageTools = dynamicToolsAnalysis.selectedToolCount?.mean || 0;
    const totalTokensSaved =
      dynamicToolsAnalysis.totalEstimatedTokensSaved || dynamicToolsAnalysis.tokenSavings?.total || 0;
    const averagePercentSaved = dynamicToolsAnalysis.averageEstimatedPercentSaved || 0;

    return [
      `Dynamic tools per prompt: ${averageTools.toFixed(1)} average`,
      `Estimated prompt tokens saved: ${Math.round(totalTokensSaved).toLocaleString()} total (${averagePercentSaved.toFixed(1)}% average)`,
    ];
  }

  /**
   * Generate detailed analysis
   */
  generateDetailedAnalysis(benchmarkResults) {
    const analysis = {
      testSuiteBreakdown: [],
      categoryAnalysis: {},
      trendAnalysis: benchmarkResults.overallStats.trendAnalysis,
      correlationFindings: benchmarkResults.overallStats.correlationAnalysis.insights,
    };

    // Analyze each test suite
    for (const suiteResult of benchmarkResults.testSuiteResults) {
      const suiteStats = this.getSuiteStats(suiteResult);
      analysis.testSuiteBreakdown.push({
        suiteName: suiteResult.suiteName,
        suiteId: suiteResult.suiteId,
        collaboration: suiteStats.collaboration,
        scenario: suiteStats.scenario,
        summary: {
          totalTests: suiteStats.totalTests,
          successRate: suiteStats.successRate,
          averageScore: suiteStats.scoreStats.percentage.mean,
          averageDuration: suiteStats.performanceStats.duration.mean,
        },
        strengths: this.identifyStrengths(suiteResult),
        weaknesses: this.identifyWeaknesses(suiteResult),
        insights: this.generateSuiteInsights(suiteResult),
      });
    }

    // Category-based analysis
    analysis.categoryAnalysis = this.analyzeByCategoriesfunction(benchmarkResults);

    return analysis;
  }

  /**
   * Generate statistical analysis
   */
  generateStatisticalAnalysis(benchmarkResults) {
    const stats = benchmarkResults.overallStats;

    return {
      descriptiveStatistics: {
        scoreDistribution: stats.scoreStats,
        performanceDistribution: stats.performanceStats,
        dynamicToolsDistribution: stats.dynamicToolsAnalysis,
        reliabilityMetrics: stats.reliabilityMetrics,
      },
      inferentialStatistics: {
        confidenceIntervals: this.calculateConfidenceIntervals(stats),
        significanceTests: this.performSignificanceTests(benchmarkResults),
        effectSizeAnalysis: this.calculateEffectSizes(benchmarkResults),
      },
      correlationAnalysis: {
        strongCorrelations: stats.correlationAnalysis.strongCorrelations,
        insights: stats.correlationAnalysis.insights,
        predictiveModels: this.buildPredictiveModels(benchmarkResults),
      },
      complexityAnalysis: stats.complexityAnalysis,
      dynamicToolsAnalysis: stats.dynamicToolsAnalysis,
    };
  }

  /**
   * Generate performance analysis
   */
  generatePerformanceAnalysis(benchmarkResults) {
    const stats = benchmarkResults.overallStats;

    return {
      responseTimeAnalysis: {
        distribution: stats.performanceStats.responseTime,
        percentiles: this.calculateResponseTimePercentiles(benchmarkResults),
        outliers: this.identifyPerformanceOutliers(benchmarkResults),
      },
      throughputAnalysis: {
        testsPerSecond: stats.performanceStats.throughput.testsPerSecond,
        bottlenecks: this.identifyBottlenecks(benchmarkResults),
        scalabilityInsights: this.analyzeScalability(benchmarkResults),
      },
      resourceUtilization: {
        tokenUsage: stats.performanceStats.tokenUsage,
        dynamicToolsTokenSavings: stats.dynamicToolsAnalysis?.tokenSavings || null,
        memoryUsage: this.estimateMemoryUsage(benchmarkResults),
        efficiency: stats.qualityMetrics.efficiency,
      },
      performanceTrends: stats.trendAnalysis.performance,
    };
  }

  /**
   * Generate error analysis
   */
  generateErrorAnalysis(benchmarkResults) {
    const errorStats = benchmarkResults.overallStats.errorAnalysis;

    return {
      errorOverview: {
        totalErrors: errorStats.totalErrors,
        errorRate: errorStats.errorRate,
        errorCategories: errorStats.errorCategories,
        mostCommonError: errorStats.mostCommonError,
      },
      errorPatterns: {
        patterns: errorStats.errorPatterns,
        trends: errorStats.errorTrends,
        rootCauseAnalysis: this.performRootCauseAnalysis(benchmarkResults),
      },
      errorImpact: {
        severityAssessment: this.assessErrorSeverity(benchmarkResults),
        recoveryAnalysis: this.analyzeErrorRecovery(benchmarkResults),
        preventionStrategies: this.suggestPreventionStrategies(errorStats),
      },
      warningAnalysis: {
        totalWarnings: errorStats.totalWarnings,
        warningRate: errorStats.warningRate,
        warningPatterns: this.analyzeWarningPatterns(benchmarkResults),
      },
    };
  }

  /**
   * Generate recommendations
   */
  generateRecommendations(benchmarkResults) {
    const stats = benchmarkResults.overallStats;
    const recommendations = {
      immediate: [],
      shortTerm: [],
      longTerm: [],
      technical: [],
      process: [],
    };

    // Immediate recommendations
    if (stats.overallSuccessRate < 70) {
      recommendations.immediate.push({
        priority: 'high',
        category: 'quality',
        title: 'Improve Instruction Following Accuracy',
        description: 'Success rate is below acceptable threshold (70%)',
        action: 'Review and refine prompt engineering strategies',
      });
    }

    if (stats.errorAnalysis.errorRate > 10) {
      recommendations.immediate.push({
        priority: 'high',
        category: 'stability',
        title: 'Reduce Error Rate',
        description: 'Error rate exceeds acceptable threshold (10%)',
        action: 'Implement better error handling and input validation',
      });
    }

    // Short-term recommendations
    if (stats.performanceStats.duration.mean > 10000) {
      recommendations.shortTerm.push({
        priority: 'medium',
        category: 'performance',
        title: 'Optimize Response Time',
        description: 'Average response time is above optimal range',
        action: 'Investigate and optimize slow-performing operations',
      });
    }

    // Long-term recommendations
    if (stats.reliabilityMetrics.scoreReliability < 80) {
      recommendations.longTerm.push({
        priority: 'medium',
        category: 'consistency',
        title: 'Improve Score Consistency',
        description: 'Score reliability is below target',
        action: 'Implement consistency training and validation',
      });
    }

    // Technical recommendations
    recommendations.technical = this.generateTechnicalRecommendations(stats);

    // Process recommendations
    recommendations.process = this.generateProcessRecommendations(benchmarkResults);

    return recommendations;
  }

  /**
   * Generate appendices
   */
  generateAppendices(benchmarkResults, includeRawData) {
    const appendices = {
      testSuiteDetails: this.generateTestSuiteDetails(benchmarkResults),
      statisticalTables: this.generateStatisticalTables(benchmarkResults),
      glossary: this.generateGlossary(),
      methodology: this.generateMethodology(),
    };

    if (includeRawData) {
      // Omit `report` from the snapshot to avoid creating a circular reference
      // when `results.report = report` is attached back onto benchmarkResults.
      const { report: _omittedReport, ...rawSnapshot } = benchmarkResults || {};
      appendices.rawData = {
        benchmarkResults: rawSnapshot,
        testResults: this.extractAllTestResults(benchmarkResults),
      };
    }

    return appendices;
  }

  /**
   * Generate chart data for visualization
   */
  generateChartData(benchmarkResults) {
    return {
      successRateChart: this.generateSuccessRateChart(benchmarkResults),
      scoreDistributionChart: this.generateScoreDistributionChart(benchmarkResults),
      performanceChart: this.generatePerformanceChart(benchmarkResults),
      errorAnalysisChart: this.generateErrorAnalysisChart(benchmarkResults),
      trendChart: this.generateTrendChart(benchmarkResults),
      correlationMatrix: this.generateCorrelationMatrix(benchmarkResults),
      complexityAnalysisChart: this.generateComplexityAnalysisChart(benchmarkResults),
    };
  }

  /**
   * Generate CSV report
   */
  generateCSVReport(benchmarkResults) {
    const csvData = [];

    // Header
    csvData.push([
      'Run ID',
      'Harness Mode',
      'Provider',
      'Model',
      'Test Suite',
      'Test #',
      'Test ID',
      'Test Name',
      'Success',
      'Score',
      'Max Score',
      'Percentage',
      'Duration (ms)',
      'Harness elapsed metric (ms)',
      'Response-text token estimate',
      'Complexity',
      'Function Calls',
      'Errors',
      'Warnings',
      'Suite Version',
      'Runtime outcome',
      'Evidence source',
      'Observed response elapsed (ms)',
      'Submitted records',
      'Returned records',
      'Reported completed results',
      'Failed results',
      'Call-only results',
      'Unknown results',
      'Configured permission',
      'Actual approval',
      'Provider usage coverage',
      'Provider requests observed',
      'Provider requests reporting usage',
      'Provider-reported token subtotal',
      'Attempted input estimate',
      'Billing cost',
    ]);

    // Data rows
    for (const suiteResult of benchmarkResults.testSuiteResults || []) {
      for (const testResult of suiteResult.testResults || []) {
        const request = testResult.llmInteractionData?.request || testResult.llmInteractionDataSummary || {};
        const maxScore = Number.isFinite(testResult.maxScore) ? testResult.maxScore : null;
        const score = Number.isFinite(testResult.score) ? testResult.score : null;
        const percentage = maxScore > 0 && score !== null ? ((score / maxScore) * 100).toFixed(1) : '';
        const evidence =
          testResult.benchmarkEvidence ||
          testResult.llmInteractionData?.benchmarkEvidence ||
          testResult.llmInteractionDataSummary?.benchmarkEvidence ||
          {};
        const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : '');
        const choice = (value, allowed) => (allowed.includes(value) ? value : 'unknown');
        csvData.push([
          benchmarkResults.harness?.run_id || '',
          benchmarkResults.harness?.harness_mode || request.harnessMode || 'unknown',
          request.provider || request.requestProvider || '',
          request.model || request.requestModel || '',
          suiteResult.suiteName,
          testResult.testNumber || '',
          testResult.testId,
          testResult.testName,
          testResult.success,
          score,
          maxScore,
          percentage,
          testResult.duration ?? '',
          testResult.metrics?.responseTime || '',
          count(testResult.metrics?.tokenCount),
          testResult.metrics?.instructionComplexity || '',
          testResult.metrics?.functionCallsCount ?? '',
          Array.isArray(testResult.errors) ? testResult.errors.length : 0,
          Array.isArray(testResult.warnings) ? testResult.warnings.length : 0,
          benchmarkResults.harness?.suite_version ?? 'legacy',
          choice(evidence.outcome, ['completed', 'blocked', 'failed', 'cancelled', 'timed_out', 'skipped']),
          choice(evidence.source, ['request_ledger', 'recovered_unverified']),
          Number.isFinite(evidence.responseMs) && evidence.responseMs >= 0 ? evidence.responseMs : '',
          count(evidence.submitted),
          count(evidence.returned),
          count(evidence.results?.completed),
          count(evidence.results?.failed),
          count(evidence.results?.callOnly),
          count(evidence.results?.unknown),
          choice(evidence.configuredPermission, ['full_access', 'full', 'design_auto', 'risk', 'ask', 'read_only']),
          'unknown',
          choice(evidence.usage?.status, ['reported', 'partial', 'input_estimate']),
          count(evidence.usage?.attempts),
          count(evidence.usage?.reportedRequests),
          count(evidence.usage?.reportedTotals?.totalTokens),
          count(evidence.usage?.inputEstimate),
          'unknown',
        ]);
      }
    }

    return csvData.map(row => row.map(cell => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
  }

  /**
   * Generate HTML report
   */
  generateHTMLReport(benchmarkResults, options = {}) {
    const includeCharts = options.includeCharts !== false;
    const report = this.generateReport(benchmarkResults, { ...options, includeCharts });
    const harnessMode = ['production-parity', 'oracle-assisted'].includes(report.metadata.harness?.harness_mode)
      ? report.metadata.harness.harness_mode
      : 'unknown';

    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${this.escapeHtml(report.metadata.reportTitle)}</title>
    <style>
        ${this.getReportCSS()}
    </style>
</head>
<body>
    <div class="report-container">
        <header class="report-header">
            <h1>${this.escapeHtml(report.metadata.reportTitle)}</h1>
            <p>Suite version: <strong>${this.escapeHtml(String(report.metadata.harness?.suite_version ?? 'legacy'))}</strong></p>
            <p>Harness mode: <strong>${this.escapeHtml(harnessMode)}</strong></p>
            <div class="report-meta">
                <p>Generated: ${this.escapeHtml(new Date(report.metadata.generatedAt).toLocaleString())}</p>
                <p>Duration: ${this.escapeHtml(report.metadata.benchmarkSession.duration)}</p>
                <p>Tests: ${this.escapeHtml(report.metadata.benchmarkSession.totalTests)}</p>
                <p>Suites: ${this.escapeHtml(report.metadata.benchmarkSession.totalSuites)}</p>
            </div>
        </header>

        <section class="executive-summary">
            <h2>Executive Summary</h2>
            ${this.renderExecutiveSummary(report.executiveSummary)}
        </section>

        ${
          includeCharts && report.charts
            ? `
        <section class="charts">
            <h2>Performance Overview</h2>
            ${this.renderCharts(report.charts)}
        </section>`
            : ''
        }

        <section class="detailed-analysis">
            <h2>Detailed Analysis</h2>
            ${this.renderDetailedAnalysis(report.detailedAnalysis)}
        </section>

        <section class="statistical-analysis">
            <h2>Statistical Analysis</h2>
            ${this.renderStatisticalAnalysis(report.statisticalAnalysis)}
        </section>

        ${
          report.llmInteractionAnalysis
            ? `
        <section class="llm-interaction-analysis">
            <h2>LLM Interaction Analysis${options.llmInteractionsFailedOnly ? ' (Failed Only)' : ''}</h2>
            ${this.renderLLMInteractionAnalysis(report.llmInteractionAnalysis)}
        </section>`
            : ''
        }

        <section class="error-analysis">
            <h2>Error Analysis</h2>
            ${this.renderErrorAnalysis(report.errorAnalysis)}
        </section>

        <section class="recommendations">
            <h2>Recommendations</h2>
            ${this.renderRecommendations(report.recommendations)}
        </section>
    </div>

    <script>
        ${this.getReportJavaScript(report.charts || {})}
    </script>
</body>
</html>`;
  }

  // Helper methods for report generation
  formatDuration(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    } else {
      return `${seconds}s`;
    }
  }

  extractPerformanceHighlights(stats) {
    const highlights = [];

    if (stats.qualityMetrics.excellence > 80) {
      highlights.push(
        `Excellent performance: ${stats.qualityMetrics.excellence.toFixed(1)}% of tests scored above 80%`
      );
    }

    if (stats.performanceStats.throughput.testsPerSecond > 1) {
      highlights.push(
        `High throughput: ${stats.performanceStats.throughput.testsPerSecond.toFixed(1)} tests per second`
      );
    }

    if (stats.reliabilityMetrics.scoreReliability > 85) {
      highlights.push(
        `Consistent performance: ${stats.reliabilityMetrics.scoreReliability.toFixed(1)}% score reliability`
      );
    }

    return highlights;
  }

  assessOverallQuality(stats) {
    const score =
      stats.overallSuccessRate * 0.3 +
      stats.scoreStats.percentage.mean * 0.3 +
      stats.qualityMetrics.excellence * 0.2 +
      stats.reliabilityMetrics.scoreReliability * 0.2;

    if (score >= 85) {
      return { level: 'Excellent', score: score.toFixed(1), description: 'Outstanding performance across all metrics' };
    }
    if (score >= 75) {
      return {
        level: 'Good',
        score: score.toFixed(1),
        description: 'Strong performance with minor areas for improvement',
      };
    }
    if (score >= 65) {
      return {
        level: 'Satisfactory',
        score: score.toFixed(1),
        description: 'Acceptable performance with room for enhancement',
      };
    }
    return {
      level: 'Needs Improvement',
      score: score.toFixed(1),
      description: 'Performance below expectations, requires attention',
    };
  }

  identifyCriticalIssues(stats) {
    const issues = [];

    if (stats.overallSuccessRate < 50) {
      issues.push({ severity: 'critical', issue: 'Very low success rate', impact: 'System reliability compromised' });
    }

    if (stats.errorAnalysis.errorRate > 20) {
      issues.push({ severity: 'critical', issue: 'High error rate', impact: 'User experience severely affected' });
    }

    if (stats.performanceStats.duration.mean > 30000) {
      issues.push({ severity: 'high', issue: 'Slow response times', impact: 'Poor user experience' });
    }

    return issues;
  }

  getTopRecommendations(stats) {
    const recommendations = [];

    if (stats.overallSuccessRate < 80) {
      recommendations.push('Focus on improving instruction following accuracy');
    }

    if (stats.errorAnalysis.errorRate > 5) {
      recommendations.push('Implement better error handling and validation');
    }

    if (stats.reliabilityMetrics.scoreReliability < 85) {
      recommendations.push('Work on consistency and repeatability');
    }

    return recommendations.slice(0, 3); // Top 3 recommendations
  }

  identifyStrengths(suiteResult) {
    const strengths = [];
    const stats = this.getSuiteStats(suiteResult);

    if (stats.successRate > 85) {
      strengths.push('High success rate');
    }

    if (stats.scoreStats.percentage.mean > 80) {
      strengths.push('Strong average performance');
    }

    if (stats.errorAnalysis.errorRate < 5) {
      strengths.push('Low error rate');
    }

    return strengths;
  }

  identifyWeaknesses(suiteResult) {
    const weaknesses = [];
    const stats = this.getSuiteStats(suiteResult);

    if (stats.successRate < 70) {
      weaknesses.push('Below-target success rate');
    }

    if (stats.errorAnalysis.errorRate > 10) {
      weaknesses.push('High error rate');
    }

    if (stats.performanceStats.duration.mean > 15000) {
      weaknesses.push('Slow response times');
    }

    return weaknesses;
  }

  generateSuiteInsights(suiteResult) {
    const insights = [];
    const stats = this.getSuiteStats(suiteResult);

    // Add suite-specific insights based on performance patterns
    if (stats.scoreStats.percentage.standardDeviation > 25) {
      insights.push('High variability in test scores suggests inconsistent performance');
    }

    if (stats.performanceStats.duration.standardDeviation > 5000) {
      insights.push('Response times vary significantly across tests');
    }

    return insights;
  }

  analyzeByCategoriesfunction(benchmarkResults) {
    // Group tests by category and analyze patterns
    const categories = {};

    for (const suiteResult of benchmarkResults.testSuiteResults) {
      const stats = this.getSuiteStats(suiteResult);
      const category = this.categorizeTestSuite(suiteResult.suiteId);
      if (!categories[category]) {
        categories[category] = {
          testCount: 0,
          successCount: 0,
          totalScore: 0,
          totalDuration: 0,
        };
      }

      categories[category].testCount += stats.totalTests;
      categories[category].successCount += stats.passedTests;
      categories[category].totalScore += stats.scoreStats.percentage.mean * stats.totalTests;
      categories[category].totalDuration += stats.performanceStats.duration.mean * stats.totalTests;
    }

    // Calculate averages
    for (const category of Object.values(categories)) {
      category.successRate = category.testCount > 0 ? (category.successCount / category.testCount) * 100 : 0;
      category.averageScore = category.testCount > 0 ? category.totalScore / category.testCount : 0;
      category.averageDuration = category.testCount > 0 ? category.totalDuration / category.testCount : 0;
    }

    return categories;
  }

  categorizeTestSuite(suiteId) {
    if (suiteId.includes('basic')) return 'Basic Operations';
    if (suiteId.includes('complex')) return 'Complex Analysis';
    if (suiteId.includes('plugin')) return 'Plugin Integration';
    if (suiteId.includes('parameter')) return 'Parameter Handling';
    if (suiteId.includes('error')) return 'Error Recovery';
    if (suiteId.includes('workflow')) return 'Multi-step Workflows';
    if (suiteId.includes('contextual')) return 'Contextual Understanding';
    if (suiteId.includes('edge')) return 'Edge Cases';
    if (suiteId.includes('performance')) return 'Performance';
    if (suiteId.includes('consistency')) return 'Consistency';
    return 'Other';
  }

  getSystemInfo() {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    return {
      userAgent: nav.userAgent || 'unknown',
      platform: nav.platform || 'unknown',
      language: nav.language || 'en',
      timestamp: Date.now(),
    };
  }

  // Additional helper methods would be implemented here...
  calculateConfidenceIntervals(stats) {
    return {
      successRate: stats.scoreStats.percentage.confidenceInterval,
      averageScore: stats.scoreStats.percentage.confidenceInterval,
    };
  }

  performSignificanceTests(benchmarkResults) {
    // Placeholder for statistical significance tests
    return {
      suiteComparison: 'Not implemented in this version',
      beforeAfterComparison: 'Not implemented in this version',
    };
  }

  calculateEffectSizes(benchmarkResults) {
    // Placeholder for effect size calculations
    return {
      cohensD: 'Not implemented in this version',
      eta2: 'Not implemented in this version',
    };
  }

  buildPredictiveModels(benchmarkResults) {
    // Placeholder for predictive model building
    return {
      successPrediction: 'Not implemented in this version',
      scorePrediction: 'Not implemented in this version',
    };
  }

  generateTechnicalRecommendations(stats) {
    const recommendations = [];

    if (stats.correlationAnalysis.strongCorrelations['complexity_vs_score'] < -0.7) {
      recommendations.push({
        category: 'algorithm',
        title: 'Optimize Complex Instruction Processing',
        description: 'Strong negative correlation between complexity and score',
        action: 'Implement specialized handling for complex instructions',
      });
    }

    return recommendations;
  }

  generateProcessRecommendations(benchmarkResults) {
    const recommendations = [];

    if (benchmarkResults.overallStats.trendAnalysis.overallTrend === 'declining') {
      recommendations.push({
        category: 'monitoring',
        title: 'Implement Continuous Monitoring',
        description: 'Performance is declining over time',
        action: 'Set up automated performance monitoring and alerts',
      });
    }

    return recommendations;
  }

  // Additional methods for HTML report generation...
  getReportCSS() {
    return `
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 20px; background: #f5f7fa; color: #1f2937; }
            .report-container { max-width: 1200px; margin: 0 auto; background: white; padding: 30px; border-radius: 10px; box-shadow: 0 2px 12px rgba(0,0,0,0.08); }
            .report-header { border-bottom: 2px solid #007acc; padding-bottom: 20px; margin-bottom: 30px; }
            .report-header h1 { color: #007acc; margin: 0 0 8px 0; }
            .report-meta { display: flex; flex-wrap: wrap; gap: 20px; margin-top: 10px; font-size: 14px; color: #555; }
            .report-meta p { margin: 0; }
            section { margin-bottom: 36px; }
            h2 { color: #1f2937; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
            h3 { color: #374151; margin-top: 16px; }
            .metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin: 16px 0; }
            .metric-card { background: #f8fafc; padding: 14px 16px; border-radius: 6px; border-left: 4px solid #007acc; }
            .metric-value { font-size: 22px; font-weight: bold; color: #007acc; }
            .metric-label { font-size: 13px; color: #4b5563; margin-top: 4px; }
            .chart-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 20px; margin: 16px 0; }
            .chart-card { background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; }
            .chart-card h3 { margin: 0 0 12px 0; font-size: 15px; }
            .bar-row { display: grid; grid-template-columns: minmax(110px, 160px) 1fr 64px; gap: 10px; align-items: center; margin: 8px 0; font-size: 13px; }
            .bar-track { background: #e5e7eb; height: 14px; border-radius: 7px; overflow: hidden; }
            .bar-fill { height: 100%; border-radius: 7px; background: linear-gradient(90deg, #3b82f6, #10b981); }
            .report-table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
            .report-table th, .report-table td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; }
            .report-table th { background: #f3f4f6; font-weight: 600; }
            .recommendation { background: #eff6ff; padding: 14px; margin: 10px 0; border-radius: 6px; border-left: 4px solid #2563eb; }
            .critical-issue { background: #fef2f2; border-left-color: #dc2626; }
            .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; text-transform: uppercase; background: #e5e7eb; }
            .badge-high { background: #fee2e2; color: #991b1b; }
            .badge-medium { background: #fef3c7; color: #92400e; }
            .success { color: #059669; }
            .warning { color: #d97706; }
            .error { color: #dc2626; }
        `;
  }

  renderExecutiveSummary(summary) {
    return `
            <div class="metric-grid">
                ${(summary.keyFindings || [])
                  .map(
                    finding => `
                    <div class="metric-card">
                        <div class="metric-label">${this.escapeHtml(finding)}</div>
                    </div>
                `
                  )
                  .join('')}
            </div>
            <div class="quality-assessment">
                <h3>Overall Quality: ${this.escapeHtml(summary.qualityAssessment?.level || 'N/A')} (${this.escapeHtml(summary.qualityAssessment?.score || '0')})</h3>
                <p>${this.escapeHtml(summary.qualityAssessment?.description || '')}</p>
            </div>
        `;
  }

  renderCharts(charts) {
    if (!charts) return '<p>No chart data available.</p>';
    const successLabels = charts.successRateChart?.data?.labels || [];
    const successValues = charts.successRateChart?.data?.values || [];
    const scoreLabels = charts.scoreDistributionChart?.data?.labels || [];
    const scoreValues = charts.scoreDistributionChart?.data?.values || [];
    const maxScoreBucket = Math.max(1, ...scoreValues);

    const successBars =
      successLabels.length > 0
        ? successLabels
            .map((label, idx) => {
              const val = Math.min(100, Math.max(0, Number(successValues[idx]) || 0));
              return `
                <div class="bar-row">
                    <span title="${this.escapeHtml(label)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${this.escapeHtml(label)}</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${val.toFixed(1)}%"></div></div>
                    <span style="text-align:right;font-weight:600;">${val.toFixed(1)}%</span>
                </div>`;
            })
            .join('')
        : '<p>No suite data available.</p>';

    const scoreBars =
      scoreLabels.length > 0
        ? scoreLabels
            .map((label, idx) => {
              const count = Number(scoreValues[idx]) || 0;
              const pct = (count / maxScoreBucket) * 100;
              return `
                <div class="bar-row">
                    <span>${this.escapeHtml(label)}</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%;background:linear-gradient(90deg,#6366f1,#8b5cf6);"></div></div>
                    <span style="text-align:right;font-weight:600;">${count}</span>
                </div>`;
            })
            .join('')
        : '<p>No score distribution data available.</p>';

    return `
            <div class="chart-grid">
                <div class="chart-card">
                    <h3>Suite Success Rate (%)</h3>
                    ${successBars}
                </div>
                <div class="chart-card">
                    <h3>Score Distribution (Tests per Bucket)</h3>
                    ${scoreBars}
                </div>
            </div>
        `;
  }

  getReportJavaScript(charts) {
    const safeJson = JSON.stringify(charts || {}).replace(/<\/script/gi, '<\\/script');
    return `window.__benchmarkReportCharts = ${safeJson};`;
  }

  generateSuccessRateChart(benchmarkResults) {
    const suites = benchmarkResults?.testSuiteResults || [];
    const labels = suites.map(s => s.suiteName || s.suiteId || 'Unknown');
    const values = suites.map(s => Number(this.getSuiteStats(s).successRate || 0));
    return {
      type: 'bar',
      data: {
        labels,
        values,
        datasets: [{ label: 'Success Rate (%)', data: values }],
      },
      options: { min: 0, max: 100 },
    };
  }

  generateScoreDistributionChart(benchmarkResults) {
    const allTests = this.getScoredTests(benchmarkResults);
    const buckets = [
      { label: '0-20%', min: 0, max: 20, count: 0 },
      { label: '21-40%', min: 20.0001, max: 40, count: 0 },
      { label: '41-60%', min: 40.0001, max: 60, count: 0 },
      { label: '61-80%', min: 60.0001, max: 80, count: 0 },
      { label: '81-100%', min: 80.0001, max: 100, count: 0 },
    ];
    for (const test of allTests) {
      const maxScore = Number(test.maxScore) || 0;
      const pct = maxScore > 0 ? ((Number(test.score) || 0) / maxScore) * 100 : 0;
      const bucket = buckets.find(b => pct >= b.min && pct <= b.max) || buckets[0];
      bucket.count++;
    }
    return {
      type: 'histogram',
      data: {
        labels: buckets.map(b => b.label),
        values: buckets.map(b => b.count),
        datasets: [{ label: 'Tests', data: buckets.map(b => b.count) }],
      },
      options: {},
    };
  }

  generatePerformanceChart(benchmarkResults) {
    const allTests = this.getScoredTests(benchmarkResults);
    const labels = allTests.map(t => t.testId || t.testName || 'test');
    const durations = allTests.map(t => Number(t.duration) || 0);
    return {
      type: 'line',
      data: {
        labels,
        values: durations,
        datasets: [{ label: 'Duration (ms)', data: durations }],
      },
      options: {},
    };
  }

  generateErrorAnalysisChart(benchmarkResults) {
    const categories = benchmarkResults?.overallStats?.errorAnalysis?.errorCategories || {};
    const labels = Object.keys(categories);
    const values = Object.values(categories).map(v => Number(v) || 0);
    return {
      type: 'pie',
      data: {
        labels,
        values,
        datasets: [{ label: 'Errors', data: values }],
      },
      options: {},
    };
  }

  generateTrendChart(benchmarkResults) {
    const allTests = this.getScoredTests(benchmarkResults);
    const labels = allTests.map((_, idx) => `#${idx + 1}`);
    const scores = allTests.map(t => {
      const maxScore = Number(t.maxScore) || 0;
      return maxScore > 0 ? Number((((Number(t.score) || 0) / maxScore) * 100).toFixed(1)) : 0;
    });
    return {
      type: 'line',
      data: {
        labels,
        values: scores,
        datasets: [{ label: 'Score (%)', data: scores }],
      },
      options: { min: 0, max: 100 },
    };
  }

  generateCorrelationMatrix(benchmarkResults) {
    const correlations = benchmarkResults?.overallStats?.correlationAnalysis?.correlations || {};
    return {
      type: 'heatmap',
      data: {
        labels: Object.keys(correlations),
        values: Object.values(correlations),
      },
      options: {},
    };
  }

  generateComplexityAnalysisChart(benchmarkResults) {
    const allTests = this.getScoredTests(benchmarkResults);
    const points = allTests.map(t => {
      const maxScore = Number(t.maxScore) || 0;
      return {
        x: Number(t.metrics?.instructionComplexity) || 0,
        y: maxScore > 0 ? Number((((Number(t.score) || 0) / maxScore) * 100).toFixed(1)) : 0,
        label: t.testId || t.testName || '',
      };
    });
    return {
      type: 'scatter',
      data: { points },
      options: {},
    };
  }

  // Additional helper methods...
  generateTestSuiteDetails(benchmarkResults) {
    return (benchmarkResults?.testSuiteResults || []).map(suite => ({
      name: suite.suiteName,
      id: suite.suiteId,
      duration: this.formatDuration(suite.duration || 0),
      stats: suite.stats,
    }));
  }

  generateStatisticalTables(benchmarkResults) {
    return {
      descriptiveStats: benchmarkResults.overallStats.scoreStats,
      performanceStats: benchmarkResults.overallStats.performanceStats,
      correlations: benchmarkResults.overallStats.correlationAnalysis.correlations,
    };
  }

  generateGlossary() {
    return {
      'Success Rate': 'Percentage of tests that passed successfully',
      Score: 'Numerical evaluation of test performance (0-100)',
      Reliability: 'Consistency of results across multiple runs',
      Throughput: 'Number of tests processed per unit time',
      'Error Rate': 'Percentage of tests that encountered errors',
    };
  }

  generateMethodology() {
    return {
      testExecution: 'Tests are executed sequentially with timeout protection',
      scoring: 'Tests are scored based on predefined criteria and expectations',
      statistics: 'Statistical analysis uses standard descriptive and inferential methods',
      reporting: 'Reports combine quantitative metrics with qualitative insights',
    };
  }

  getScoredTests(benchmarkResults) {
    return this.extractAllTestResults(benchmarkResults).filter(test => test.status !== 'skipped');
  }

  extractAllTestResults(benchmarkResults) {
    const allResults = [];
    for (const suite of benchmarkResults?.testSuiteResults || []) {
      allResults.push(...(suite.testResults || []));
    }
    return allResults;
  }

  calculateResponseTimePercentiles(benchmarkResults) {
    const times = this.getScoredTests(benchmarkResults)
      .map(t => Number(t.metrics?.responseTime || t.duration || 0))
      .filter(v => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);

    if (times.length === 0) {
      return { p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, min: 0, max: 0 };
    }
    const at = p => {
      const idx = Math.min(times.length - 1, Math.max(0, Math.ceil((p / 100) * times.length) - 1));
      return Math.round(times[idx]);
    };
    return {
      p50: at(50),
      p75: at(75),
      p90: at(90),
      p95: at(95),
      p99: at(99),
      min: Math.round(times[0]),
      max: Math.round(times[times.length - 1]),
    };
  }

  identifyPerformanceOutliers(benchmarkResults) {
    const tests = this.getScoredTests(benchmarkResults);
    const durations = tests.map(t => Number(t.duration) || 0).filter(v => v > 0);
    if (durations.length < 3) return [];
    const mean = durations.reduce((sum, v) => sum + v, 0) / durations.length;
    const variance = durations.reduce((sum, v) => sum + (v - mean) ** 2, 0) / durations.length;
    const threshold = mean + 2 * Math.sqrt(variance);
    return tests
      .filter(t => (Number(t.duration) || 0) > threshold)
      .map(t => ({
        testId: t.testId,
        testName: t.testName,
        duration: t.duration,
        threshold: Math.round(threshold),
      }))
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 10);
  }

  identifyBottlenecks(benchmarkResults) {
    return (benchmarkResults?.testSuiteResults || [])
      .map(suite => ({
        suiteId: suite.suiteId,
        suiteName: suite.suiteName,
        averageDuration: Math.round(this.getSuiteStats(suite).performanceStats?.duration?.mean || 0),
        totalDuration: suite.duration || 0,
      }))
      .sort((a, b) => b.averageDuration - a.averageDuration)
      .slice(0, 5);
  }

  analyzeScalability(benchmarkResults) {
    const tests = this.getScoredTests(benchmarkResults);
    const totalDurationSec = (benchmarkResults?.duration || 0) / 1000;
    return {
      totalTests: tests.length,
      totalDurationSeconds: Number(totalDurationSec.toFixed(2)),
      averageSecondsPerTest: tests.length > 0 ? Number((totalDurationSec / tests.length).toFixed(2)) : 0,
    };
  }

  estimateMemoryUsage(_benchmarkResults) {
    if (typeof performance !== 'undefined' && performance.memory) {
      return {
        available: true,
        usedMB: Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2)),
        totalMB: Number((performance.memory.totalJSHeapSize / (1024 * 1024)).toFixed(2)),
      };
    }
    return { available: false };
  }

  performRootCauseAnalysis(benchmarkResults) {
    const causes = {};
    for (const test of this.extractAllTestResults(benchmarkResults)) {
      for (const err of test.errors || []) {
        const msg = String(err || '').toLowerCase();
        const key = msg.includes('timeout')
          ? 'timeout'
          : msg.includes('network') || msg.includes('fetch')
            ? 'network'
            : msg.includes('parameter') || msg.includes('schema')
              ? 'parameter_mismatch'
              : msg.includes('tool')
                ? 'tool_selection'
                : 'other';
        causes[key] = (causes[key] || 0) + 1;
      }
    }
    return causes;
  }

  assessErrorSeverity(benchmarkResults) {
    const tests = this.extractAllTestResults(benchmarkResults);
    return {
      errors: tests.filter(t => t.status === 'error').length,
      failures: tests.filter(
        t => !t.success && t.status !== 'error' && t.status !== 'skipped' && t.status !== 'cancelled'
      ).length,
      skipped: tests.filter(t => t.status === 'skipped').length,
      cancelled: tests.filter(t => t.status === 'cancelled').length,
    };
  }

  analyzeErrorRecovery(benchmarkResults) {
    const tests = this.getScoredTests(benchmarkResults);
    const failedWithPartial = tests.filter(
      t => !t.success && (t.llmInteractionDataSummary?.functionCallCount > 0 || t.actualResult?.tool_name)
    ).length;
    return {
      failedWithPartialProgress: failedWithPartial,
      totalFailed: tests.filter(t => !t.success).length,
    };
  }

  suggestPreventionStrategies(errorStats) {
    const strategies = [];
    if ((errorStats?.errorRate || 0) > 10) {
      strategies.push('Inspect failing prompts and verify required tool schemas and parameter hints.');
    }
    if ((errorStats?.errorCategories?.timeout || 0) > 0) {
      strategies.push('Increase test timeout or use individual test timeouts for long-running bioinformatics tools.');
    }
    if ((errorStats?.errorCategories?.network || 0) > 0) {
      strategies.push('Verify LLM provider endpoint connectivity and enable batch rate-limit delays if throttled.');
    }
    return strategies;
  }

  analyzeWarningPatterns(benchmarkResults) {
    const counts = {};
    for (const test of this.extractAllTestResults(benchmarkResults)) {
      for (const warning of test.warnings || []) {
        const key = String(warning || '').slice(0, 80);
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  }

  static renderScenario(metrics) {
    if (!metrics) return '';
    const value = (n, unit = '%') => (Number.isFinite(n) ? n.toFixed(1) + unit : 'N/A');
    const assessment = Number.isSafeInteger(metrics.assessed) && metrics.assessed > 0
      ? `Scoring v${metrics.scoringVersion === 4 ? 4 : 3} (${metrics.assessed} scenarios) · Tasks completed ${value(metrics.taskPassRate)} ·
         ${metrics.scoringVersion === 4 ? 'Strict parameters ' + value(metrics.parameterPassRate) + ' · ' : ''}Strict tool traces ${value(metrics.tracePassRate)} · Reads in scope ${value(metrics.scopePassRate)} ·
         Extra reads ${Number.isSafeInteger(metrics.extraReads) ? metrics.extraReads : 'N/A'} ·
         Correct values ${value(metrics.valuePassRate)} · Exact replies ${value(metrics.replyPassRate)} · `
      : '';
    return `<p>Simulated workspace · ${Number.isSafeInteger(metrics.scenarios) ? metrics.scenarios : 0} scored scenarios ·
      ${Number.isInteger(metrics.unscored) ? metrics.unscored + ' unscored · Final state correct ' + value(metrics.finalStatePassRate) + ' ·' : ''}
      ${Number.isSafeInteger(metrics.runtimeErrors) ? 'Runtime errors ' + metrics.runtimeErrors + ' · Runtime completion ' + value(metrics.runtimeCompletionRate) + ' · ' : ''}
      ${assessment}Follow-up turns passed ${value(metrics.followUpPassRate)} · ${assessment ? 'Correct targets' : 'Target turns passed'} ${value(metrics.targetPassRate)} ·
      Recovery ${value(metrics.recoveryRate)} · Unexpected write attempts ${value(metrics.unexpectedWriteRate)} ·
      Mean calls ${value(metrics.meanCalls, '')} · Mean tokens ${value(metrics.meanTokens, '')}</p>`;
  }

  static renderCollaboration(metrics) {
    if (!metrics) return '';
    const labels = {
      delegationAccuracy: 'Delegation decision accuracy',
      agentSelectionAccuracy: 'Strict assignment accuracy',
      targetAccuracy: 'Agent target accuracy',
      overDelegationRate: 'Over-delegation rate',
      repeatedAssignmentRate: 'Delegated responses with repeated assignments',
      budgetCompliance: 'Delegation budget compliance',
      answerAccuracy: 'Final answer accuracy',
      failureStatusAccuracy: 'Failure status in the correct position',
      partialEvidenceAccuracy: 'Partial evidence in source order',
      integrationAccuracy: 'Evidence integration accuracy',
      unnecessaryDelegationRate: 'Unnecessary delegation rate',
      recoveryRate: 'Recovery rate',
      parallelRoundAccuracy: 'Same-round assignment accuracy',
      handoffAccuracy: 'Sequential handoff accuracy',
    };
    const items = Object.entries(labels).map(
      ([key, label]) => `<li>${label} — ${metrics[key] == null ? 'N/A' : Number(metrics[key]).toFixed(1) + '%'}</li>`
    );
    if (metrics.averageLatencyMs != null) {
      items.push(`<li>Mean response time — ${Math.round(metrics.averageLatencyMs)} ms</li>`);
    }
    const tokens =
      metrics.reportedTokens == null
        ? 'N/A'
        : `${Number(metrics.reportedTokens)} across ${Number(metrics.tokenSamples)} responses${metrics.estimated ? ' (includes estimates)' : ''}`;
    items.push(`<li>Lead model tokens — ${tokens}</li>`);
    return `<p>Simulated workspace agents · ${Number(metrics.evaluated)} evaluated responses</p><ul>${items.join('')}</ul>`;
  }

  renderDetailedAnalysis(analysis) {
    const suites = analysis?.testSuiteBreakdown || [];
    if (suites.length === 0) {
      return '<p>No test suite results recorded.</p>';
    }
    const rows = suites
      .map(
        s => `
        <tr>
            <td>${this.escapeHtml(s.suiteName || s.suiteId)}</td>
            <td>${this.escapeHtml(s.summary?.totalTests ?? 0)}</td>
            <td>${Number(s.summary?.successRate || 0).toFixed(1)}%</td>
            <td>${Number(s.summary?.averageScore || 0).toFixed(1)}%</td>
            <td>${Math.round(Number(s.summary?.averageDuration || 0))} ms</td>
            <td>${this.escapeHtml((s.weaknesses || []).join('; ') || 'None')}</td>
        </tr>`
      )
      .join('');
    return `
        <table class="report-table">
            <thead>
                <tr>
                    <th>Suite</th>
                    <th>Tests</th>
                    <th>Success Rate</th>
                    <th>Avg Score</th>
                    <th>Avg Duration</th>
                    <th>Noted Issues</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
        ${suites.map(s => BenchmarkReportGenerator.renderCollaboration(s.collaboration) + BenchmarkReportGenerator.renderScenario(s.scenario)).join('')}
    `;
  }

  renderStatisticalAnalysis(analysis) {
    const scorePct = analysis?.descriptiveStatistics?.scoreDistribution?.percentage || {};
    const duration = analysis?.descriptiveStatistics?.performanceDistribution?.duration || {};
    const reliability = analysis?.descriptiveStatistics?.reliabilityMetrics || {};
    return `
        <div class="metric-grid">
            <div class="metric-card">
                <div class="metric-value">${Number(scorePct.mean || 0).toFixed(1)}%</div>
                <div class="metric-label">Mean Score (σ = ${Number(scorePct.standardDeviation || 0).toFixed(1)})</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number(scorePct.median || 0).toFixed(1)}%</div>
                <div class="metric-label">Median Score</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number.isFinite(duration.mean) ? Math.round(duration.mean) + ' ms' : 'N/A'}</div>
                <div class="metric-label">Mean Test Duration</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number(reliability.scoreReliability || 0).toFixed(1)}%</div>
                <div class="metric-label">Score Reliability</div>
            </div>
        </div>
    `;
  }

  renderLLMInteractionAnalysis(analysis) {
    const summary = analysis?.summary || {};
    const providerRows = Object.entries(analysis?.providerAnalysis || {})
      .map(
        ([provider, stats]) => `
        <tr>
            <td>${this.escapeHtml(provider)}</td>
            <td>${stats.interactions || 0}</td>
            <td>${stats.successful || 0}</td>
            <td>${stats.failed || 0}</td>
            <td>${stats.responseTimeCount > 0 ? Math.round(stats.totalResponseTime / stats.responseTimeCount) + ' ms' : 'N/A'}</td>
            <td>${stats.usageCount > 0 ? stats.totalTokens : 'N/A'} (${stats.usageCount || 0}/${stats.interactions || 0})</td>
        </tr>`
      )
      .join('');

    return `
        <div class="metric-grid">
            <div class="metric-card">
                <div class="metric-value">${summary.totalInteractions || 0}</div>
                <div class="metric-label">Total Interactions</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${summary.successfulInteractions || 0}</div>
                <div class="metric-label">No heuristic error signal</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${summary.failedInteractions || 0}</div>
                <div class="metric-label">Heuristic error signal</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number.isFinite(summary.averageResponseTime) ? Math.round(summary.averageResponseTime) + ' ms' : 'N/A'}</div>
                <div class="metric-label">Avg observed response (${summary.responseTimeCount || 0}/${summary.totalInteractions || 0})</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number.isFinite(summary.totalTokensUsed) ? summary.totalTokensUsed.toLocaleString() : 'N/A'}</div>
                <div class="metric-label">Reported token subtotal (${summary.usageCount || 0}/${summary.totalInteractions || 0})</div>
            </div>
        </div>
        <p>Runtime outcomes (not evaluator grades): ${
          Object.entries(summary.runtimeOutcomes || {})
            .filter(
              ([key, value]) =>
                ['completed', 'blocked', 'failed', 'cancelled', 'timed_out', 'skipped', 'unknown'].includes(key) &&
                Number.isSafeInteger(value) &&
                value >= 0
            )
            .map(([key, value]) => key + ': ' + value)
            .join(' · ') || 'unknown'
        }.
          Unassessed response heuristics: ${summary.unassessedInteractions || 0}. Billing cost: unknown.</p>
        ${
          providerRows
            ? `
        <table class="report-table">
            <thead>
                <tr>
                    <th>Provider</th>
                    <th>Interactions</th>
                    <th>No heuristic error</th>
                    <th>Heuristic error</th>
                    <th>Avg observed response</th>
                    <th>Reported token subtotal / coverage</th>
                </tr>
            </thead>
            <tbody>${providerRows}</tbody>
        </table>`
            : ''
        }
    `;
  }

  renderErrorAnalysis(analysis) {
    const overview = analysis?.errorOverview || {};
    const rootCauses = analysis?.errorPatterns?.rootCauseAnalysis || {};
    const causeRows = Object.entries(rootCauses)
      .map(
        ([cause, count]) => `
        <tr>
            <td>${this.escapeHtml(cause)}</td>
            <td>${count}</td>
        </tr>`
      )
      .join('');

    return `
        <div class="metric-grid">
            <div class="metric-card">
                <div class="metric-value">${overview.totalErrors || 0}</div>
                <div class="metric-label">Total Errors</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${Number(overview.errorRate || 0).toFixed(1)}%</div>
                <div class="metric-label">Error Rate</div>
            </div>
            <div class="metric-card">
                <div class="metric-value">${analysis?.warningAnalysis?.totalWarnings || 0}</div>
                <div class="metric-label">Total Warnings</div>
            </div>
        </div>
        ${
          causeRows
            ? `
        <table class="report-table">
            <thead><tr><th>Root Cause Category</th><th>Count</th></tr></thead>
            <tbody>${causeRows}</tbody>
        </table>`
            : '<p>No errors recorded in this benchmark run.</p>'
        }
    `;
  }

  renderRecommendations(recommendations) {
    const allItems = [
      ...(recommendations?.immediate || []),
      ...(recommendations?.shortTerm || []),
      ...(recommendations?.longTerm || []),
      ...(recommendations?.technical || []),
      ...(recommendations?.process || []),
    ];
    if (allItems.length === 0) {
      return '<p class="success">No critical issues detected. Current benchmark results meet quality thresholds.</p>';
    }
    return allItems
      .map(
        rec => `
        <div class="recommendation ${rec.priority === 'high' ? 'critical-issue' : ''}">
            <strong>${this.escapeHtml(rec.title || rec.category || 'Recommendation')}</strong>
            ${rec.priority ? `<span class="badge badge-${this.escapeHtml(rec.priority)}">${this.escapeHtml(rec.priority)}</span>` : ''}
            <p style="margin:6px 0 4px 0;">${this.escapeHtml(rec.description || '')}</p>
            ${rec.action ? `<small><strong>Action:</strong> ${this.escapeHtml(rec.action)}</small>` : ''}
        </div>`
      )
      .join('');
  }

  /**
   * CRITICAL ENHANCEMENT: Generate comprehensive LLM interaction analysis
   */
  generateLLMInteractionAnalysis(benchmarkResults, options = {}) {
    const analysis = {
      summary: {
        totalInteractions: 0,
        successfulInteractions: 0,
        failedInteractions: 0,
        averageResponseTime: null,
        totalTokensUsed: null,
        responseTimeCount: 0,
        usageCount: 0,
        unassessedInteractions: 0,
        runtimeOutcomes: { completed: 0, blocked: 0, failed: 0, cancelled: 0, timed_out: 0, skipped: 0, unknown: 0 },
        averageConfidence: 0,
      },
      providerAnalysis: {},
      modelAnalysis: {},
      timeoutAnalysis: {},
      errorPatterns: {},
      responseQualityDistribution: {},
    };

    const allInteractions = this.extractAllLLMInteractions(benchmarkResults, options);
    analysis.summary.totalInteractions = allInteractions.length;

    if (allInteractions.length === 0) {
      return analysis;
    }

    // Analyze interactions by provider and model
    const providerStats = {};
    const modelStats = {};
    let totalResponseTime = 0;
    let totalTokens = 0;
    let totalConfidence = 0;
    let confidenceCount = 0;

    allInteractions.forEach(interaction => {
      const provider = interaction.request?.provider || 'unknown';
      const model = interaction.request?.model || 'unknown';

      // Provider analysis
      if (!providerStats[provider]) {
        providerStats[provider] = {
          interactions: 0,
          successful: 0,
          failed: 0,
          totalResponseTime: 0,
          responseTimeCount: 0,
          totalTokens: 0,
          usageCount: 0,
          unassessed: 0,
        };
      }

      providerStats[provider].interactions++;
      if (interaction.analysis?.isError === false) {
        providerStats[provider].successful++;
        analysis.summary.successfulInteractions++;
      } else if (interaction.analysis?.isError === true) {
        providerStats[provider].failed++;
        analysis.summary.failedInteractions++;
      } else {
        providerStats[provider].unassessed++;
        analysis.summary.unassessedInteractions++;
      }
      const evidence = interaction.benchmarkEvidence;
      const runtime = ['completed', 'blocked', 'cancelled', 'failed', 'timed_out', 'skipped'].includes(
        evidence?.outcome
      )
        ? evidence.outcome
        : 'unknown';
      analysis.summary.runtimeOutcomes[runtime]++;
      // Legacy records don't establish whether timing was captured from a
      // real returned response or reconstructed after an error.
      const responseTime = evidence?.version === 1 ? evidence.responseMs : null;
      if (Number.isFinite(responseTime) && responseTime >= 0) {
        providerStats[provider].totalResponseTime += responseTime;
        providerStats[provider].responseTimeCount++;
        totalResponseTime += responseTime;
        analysis.summary.responseTimeCount++;
      }
      const reported = evidence?.version === 1 ? evidence.usage?.reportedTotals?.totalTokens : null;
      if (Number.isSafeInteger(reported) && reported >= 0) {
        providerStats[provider].totalTokens += reported;
        providerStats[provider].usageCount++;
        totalTokens += reported;
        analysis.summary.usageCount++;
      }

      // Model analysis
      if (!modelStats[model]) {
        modelStats[model] = {
          interactions: 0,
          averageConfidence: 0,
          averageComplexity: 0,
          averageAmbiguity: 0,
          _confidenceSum: 0,
          _confidenceCount: 0,
          _complexitySum: 0,
          _complexityCount: 0,
          _ambiguitySum: 0,
          _ambiguityCount: 0,
        };
      }

      modelStats[model].interactions++;

      if (Number.isFinite(interaction.analysis?.confidence)) {
        totalConfidence += interaction.analysis.confidence;
        confidenceCount++;
        modelStats[model]._confidenceSum += interaction.analysis.confidence;
        modelStats[model]._confidenceCount++;
      }
      if (Number.isFinite(interaction.analysis?.complexity)) {
        modelStats[model]._complexitySum += interaction.analysis.complexity;
        modelStats[model]._complexityCount++;
      }
      if (Number.isFinite(interaction.analysis?.ambiguity)) {
        modelStats[model]._ambiguitySum += interaction.analysis.ambiguity;
        modelStats[model]._ambiguityCount++;
      }
    });

    // Finalize model averages and strip internal accumulators
    Object.values(modelStats).forEach(stat => {
      stat.averageConfidence = stat._confidenceCount > 0 ? stat._confidenceSum / stat._confidenceCount : 0;
      stat.averageComplexity = stat._complexityCount > 0 ? stat._complexitySum / stat._complexityCount : 0;
      stat.averageAmbiguity = stat._ambiguityCount > 0 ? stat._ambiguitySum / stat._ambiguityCount : 0;
      delete stat._confidenceSum;
      delete stat._confidenceCount;
      delete stat._complexitySum;
      delete stat._complexityCount;
      delete stat._ambiguitySum;
      delete stat._ambiguityCount;
    });

    // Calculate averages
    analysis.summary.averageResponseTime =
      analysis.summary.responseTimeCount > 0 ? totalResponseTime / analysis.summary.responseTimeCount : null;
    analysis.summary.totalTokensUsed = analysis.summary.usageCount > 0 ? totalTokens : null;
    analysis.summary.averageConfidence = confidenceCount > 0 ? totalConfidence / confidenceCount : 0;

    analysis.providerAnalysis = providerStats;
    analysis.modelAnalysis = modelStats;

    return analysis;
  }

  /**
   * Extract all LLM interactions from benchmark results
   */
  extractAllLLMInteractions(benchmarkResults, options = {}) {
    const interactions = [];

    if (benchmarkResults.testSuiteResults) {
      benchmarkResults.testSuiteResults.forEach(suiteResult => {
        if (suiteResult.testResults) {
          suiteResult.testResults.forEach(testResult => {
            if (testResult.status === 'skipped') return;
            if (testResult.llmInteractionData) {
              const interaction = {
                ...testResult.llmInteractionData,
                benchmarkEvidence: testResult.benchmarkEvidence || testResult.llmInteractionData.benchmarkEvidence,
                testInfo: this.buildLLMInteractionTestInfo(suiteResult, testResult),
              };
              if (!options.failedOnly || this.isFailedLLMInteraction(interaction)) {
                interactions.push(interaction);
              }
            } else if (testResult.llmInteractionDataSummary) {
              const interaction = {
                testId: testResult.llmInteractionDataSummary.testId,
                testNumber: testResult.llmInteractionDataSummary.testNumber,
                testName: testResult.llmInteractionDataSummary.testName,
                benchmarkEvidence:
                  testResult.benchmarkEvidence || testResult.llmInteractionDataSummary.benchmarkEvidence,
                request: {
                  provider: testResult.llmInteractionDataSummary.requestProvider,
                  model: testResult.llmInteractionDataSummary.requestModel,
                  systemPromptLength: testResult.llmInteractionDataSummary.requestSystemPromptLength,
                  contextLength: testResult.llmInteractionDataSummary.requestContextLength,
                  dynamicToolsAnalysis: testResult.llmInteractionDataSummary.dynamicToolsAnalysis,
                },
                response: {
                  responseTime: testResult.llmInteractionDataSummary.responseTime,
                  executionRounds: testResult.llmInteractionDataSummary.executionRounds,
                  tokenUsage: testResult.llmInteractionDataSummary.tokenUsage,
                  _summaryOnly: true,
                  _diskPath: testResult.llmInteractionDataSummary.diskPath,
                },
                analysis: {
                  isError: testResult.llmInteractionDataSummary.analysisIsError,
                  errorType: testResult.llmInteractionDataSummary.analysisErrorType,
                  confidence: testResult.llmInteractionDataSummary.analysisConfidence,
                },
                testInfo: this.buildLLMInteractionTestInfo(suiteResult, testResult),
              };
              if (!options.failedOnly || this.isFailedLLMInteraction(interaction)) {
                interactions.push(interaction);
              }
            }
          });
        }
      });
    }

    return interactions;
  }

  buildLLMInteractionTestInfo(suiteResult, testResult) {
    return {
      testId: testResult.testId,
      testNumber: testResult.testNumber,
      testName: testResult.testName,
      suiteId: testResult.suiteId || suiteResult.suiteId,
      suiteName: suiteResult.suiteName,
      score: testResult.score,
      success: testResult.success,
      duration: testResult.duration,
      status: testResult.status,
    };
  }

  isFailedLLMInteraction(interaction) {
    return (
      interaction.analysis?.isError === true ||
      interaction.testInfo?.success === false ||
      interaction.testInfo?.status === 'failed'
    );
  }

  /**
   * Generate conversation flows analysis
   */
  generateConversationFlows(benchmarkResults, options = {}) {
    const flows = {
      totalConversations: 0,
      averageLength: 0,
      successfulFlows: 0,
      interruptedFlows: 0,
      flowPatterns: {},
      commonFailurePoints: [],
    };

    const allInteractions = this.extractAllLLMInteractions(benchmarkResults, options);

    // Group interactions by test to analyze conversation flows
    const conversationsByTest = {};
    allInteractions.forEach(interaction => {
      const testId = interaction.testId;
      if (!conversationsByTest[testId]) {
        conversationsByTest[testId] = [];
      }
      conversationsByTest[testId].push(interaction);
    });

    flows.totalConversations = Object.keys(conversationsByTest).length;

    // Analyze each conversation flow
    Object.values(conversationsByTest).forEach(conversation => {
      const isSuccessful = conversation.every(interaction => !interaction.analysis?.isError);
      if (isSuccessful) {
        flows.successfulFlows++;
      } else {
        flows.interruptedFlows++;
      }
    });

    return flows;
  }

  /**
   * Generate prompt analysis
   */
  generatePromptAnalysis(benchmarkResults, options = {}) {
    const analysis = {
      promptStats: {
        averageLength: 0,
        maxLength: 0,
        minLength: 0,
        commonPatterns: [],
      },
      systemPromptAnalysis: {
        length: 0,
        toolsAvailable: 0,
        contextProvided: false,
      },
      instructionAnalysis: {
        averageComplexity: 0,
        averageAmbiguity: 0,
        mostComplexInstructions: [],
        mostAmbiguousInstructions: [],
      },
    };

    const allInteractions = this.extractAllLLMInteractions(benchmarkResults, options);

    if (allInteractions.length === 0) {
      return analysis;
    }

    // Analyze prompts
    const promptLengths = [];
    let totalComplexity = 0;
    let totalAmbiguity = 0;
    let complexityCount = 0;
    let ambiguityCount = 0;

    allInteractions.forEach(interaction => {
      if (interaction.request?.fullPrompt) {
        promptLengths.push(interaction.request.fullPrompt.length);
      }

      if (Number.isFinite(interaction.analysis?.complexity)) {
        totalComplexity += interaction.analysis.complexity;
        complexityCount++;
      }

      if (Number.isFinite(interaction.analysis?.ambiguity)) {
        totalAmbiguity += interaction.analysis.ambiguity;
        ambiguityCount++;
      }
    });

    if (promptLengths.length > 0) {
      analysis.promptStats.averageLength = promptLengths.reduce((a, b) => a + b, 0) / promptLengths.length;
      analysis.promptStats.maxLength = Math.max(...promptLengths);
      analysis.promptStats.minLength = Math.min(...promptLengths);
    }

    analysis.instructionAnalysis.averageComplexity = complexityCount > 0 ? totalComplexity / complexityCount : 0;
    analysis.instructionAnalysis.averageAmbiguity = ambiguityCount > 0 ? totalAmbiguity / ambiguityCount : 0;

    return analysis;
  }

  /**
   * Generate response patterns analysis
   */
  generateResponsePatterns(benchmarkResults, options = {}) {
    const patterns = {
      responseTypes: {
        functionCalls: 0,
        textResponses: 0,
        errorResponses: 0,
        mixedResponses: 0,
      },
      commonResponsePatterns: [],
      successfulResponsePatterns: [],
      failedResponsePatterns: [],
      responseQualityDistribution: {
        highConfidence: 0,
        mediumConfidence: 0,
        lowConfidence: 0,
      },
    };

    const allInteractions = this.extractAllLLMInteractions(benchmarkResults, options);

    allInteractions.forEach(interaction => {
      const response = interaction.response?.rawResponse || '';
      const confidence = interaction.analysis?.confidence || 0;

      // Classify response types
      if (response.includes('tool_name') && response.includes('parameters')) {
        patterns.responseTypes.functionCalls++;
      } else if (interaction.analysis?.isError) {
        patterns.responseTypes.errorResponses++;
      } else {
        patterns.responseTypes.textResponses++;
      }

      // Classify confidence levels
      if (confidence >= 80) {
        patterns.responseQualityDistribution.highConfidence++;
      } else if (confidence >= 50) {
        patterns.responseQualityDistribution.mediumConfidence++;
      } else {
        patterns.responseQualityDistribution.lowConfidence++;
      }
    });

    return patterns;
  }
}

// Make available globally
window.BenchmarkReportGenerator = BenchmarkReportGenerator;
