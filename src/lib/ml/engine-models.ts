

import type { FeatureRow, ConfusionMatrix, ModelMetrics, TrainingConfig } from "./engine";

export function sigmoid(z: number): number {
  if (z > 500) return 1;
  if (z < -500) return 0;
  return 1 / (1 + Math.exp(-z));
}

export function trainLogisticRegression(
  X: number[][],
  y: number[],
  learningRate: number,
  epochs: number
): { weights: number[]; bias: number; lossHistory: number[] } {
  const n = X.length;
  const d = X[0].length;

  // Xavier initialization for better convergence
  const scale = Math.sqrt(2 / (d + 1));
  const weights = Array.from({ length: d }, () => (Math.random() - 0.5) * scale);
  let bias = 0;
  const lossHistory: number[] = [];

  // Class-balanced sample weights
  const posCount = y.filter((v) => v === 1).length;
  const negCount = n - posCount;
  const posWeight = n / (2 * Math.max(posCount, 1));
  const negWeight = n / (2 * Math.max(negCount, 1));

  // L2 regularization lambda
  const lambda = 0.001;

  // Adam optimizer parameters
  const mW = new Array(d).fill(0);
  const vW = new Array(d).fill(0);
  let mB = 0, vB = 0;
  const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;

  for (let epoch = 0; epoch < epochs; epoch++) {
    // Forward pass
    const predictions = X.map((xi) => sigmoid(weights.reduce((sum, w, j) => sum + w * xi[j], 0) + bias));

    // Weighted binary cross-entropy loss + L2 regularization
    const l2Penalty = weights.reduce((sum, w) => sum + w * w, 0) * lambda;
    const loss =
      predictions.reduce((sum, p, i) => {
        const clipped = Math.max(1e-7, Math.min(1 - 1e-7, p));
        const w = y[i] === 1 ? posWeight : negWeight;
        return sum - w * (y[i] * Math.log(clipped) + (1 - y[i]) * Math.log(1 - clipped));
      }, 0) / n + l2Penalty;
    lossHistory.push(loss);

    // Gradients with class weights and L2
    const dw = new Array(d).fill(0);
    let db = 0;

    for (let i = 0; i < n; i++) {
      const w = y[i] === 1 ? posWeight : negWeight;
      const error = (predictions[i] - y[i]) * w;
      for (let j = 0; j < d; j++) {
        dw[j] += error * X[i][j];
      }
      db += error;
    }

    // Add L2 gradient
    for (let j = 0; j < d; j++) {
      dw[j] = dw[j] / n + lambda * weights[j];
    }
    db /= n;

    // Adam optimizer update
    const t = epoch + 1;
    for (let j = 0; j < d; j++) {
      mW[j] = beta1 * mW[j] + (1 - beta1) * dw[j];
      vW[j] = beta2 * vW[j] + (1 - beta2) * dw[j] * dw[j];
      const mHat = mW[j] / (1 - Math.pow(beta1, t));
      const vHat = vW[j] / (1 - Math.pow(beta2, t));
      weights[j] -= learningRate * mHat / (Math.sqrt(vHat) + eps);
    }
    mB = beta1 * mB + (1 - beta1) * db;
    vB = beta2 * vB + (1 - beta2) * db * db;
    const mBHat = mB / (1 - Math.pow(beta1, t));
    const vBHat = vB / (1 - Math.pow(beta2, t));
    bias -= learningRate * mBHat / (Math.sqrt(vBHat) + eps);
  }

  return { weights, bias, lossHistory };
}

export function predictLogisticRegression(X: number[][], weights: number[], bias: number): number[] {
  return X.map((xi) => sigmoid(weights.reduce((sum, w, j) => sum + w * xi[j], 0) + bias));
}

// ========================
// Decision Tree (CART)
// ========================

export interface TreeNode {
  isLeaf: boolean;
  prediction?: number;
  probability?: number;
  featureIndex?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
  samples?: number;
}

export function giniImpurity(labels: number[]): number {
  if (labels.length === 0) return 0;
  const p1 = labels.filter((l) => l === 1).length / labels.length;
  const p0 = 1 - p1;
  return 1 - p1 * p1 - p0 * p0;
}

export function buildDecisionTree(
  X: number[][],
  y: number[],
  maxDepth: number,
  minSamplesSplit: number,
  depth = 0
): TreeNode {
  const n = y.length;
  const posCount = y.filter((l) => l === 1).length;
  const negCount = n - posCount;

  // Leaf conditions
  if (depth >= maxDepth || n < minSamplesSplit || posCount === 0 || negCount === 0) {
    return {
      isLeaf: true,
      prediction: posCount >= negCount ? 1 : 0,
      probability: n > 0 ? posCount / n : 0.5,
      samples: n,
    };
  }

  const numFeatures = X[0].length;
  let bestGini = Infinity;
  let bestFeature = 0;
  let bestThreshold = 0;
  let bestLeftIdx: number[] = [];
  let bestRightIdx: number[] = [];

  // Try each feature
  for (let f = 0; f < numFeatures; f++) {
    // Get unique sorted values for this feature
    const uniqueValues = [...new Set(X.map((xi) => xi[f]))].sort((a, b) => a - b);

    // Try midpoints between consecutive values (limit candidates for performance)
    const step = Math.max(1, Math.floor(uniqueValues.length / 50));
    for (let v = 0; v < uniqueValues.length - 1; v += step) {
      const threshold = (uniqueValues[v] + uniqueValues[Math.min(v + step, uniqueValues.length - 1)]) / 2;

      const leftIdx: number[] = [];
      const rightIdx: number[] = [];

      for (let i = 0; i < n; i++) {
        if (X[i][f] <= threshold) leftIdx.push(i);
        else rightIdx.push(i);
      }

      if (leftIdx.length === 0 || rightIdx.length === 0) continue;

      const leftLabels = leftIdx.map((i) => y[i]);
      const rightLabels = rightIdx.map((i) => y[i]);

      const gini =
        (leftIdx.length / n) * giniImpurity(leftLabels) +
        (rightIdx.length / n) * giniImpurity(rightLabels);

      if (gini < bestGini) {
        bestGini = gini;
        bestFeature = f;
        bestThreshold = threshold;
        bestLeftIdx = leftIdx;
        bestRightIdx = rightIdx;
      }
    }
  }

  // If no good split found
  if (bestGini === Infinity || bestLeftIdx.length === 0 || bestRightIdx.length === 0) {
    return {
      isLeaf: true,
      prediction: posCount >= negCount ? 1 : 0,
      probability: n > 0 ? posCount / n : 0.5,
      samples: n,
    };
  }

  const leftX = bestLeftIdx.map((i) => X[i]);
  const leftY = bestLeftIdx.map((i) => y[i]);
  const rightX = bestRightIdx.map((i) => X[i]);
  const rightY = bestRightIdx.map((i) => y[i]);

  return {
    isLeaf: false,
    featureIndex: bestFeature,
    threshold: bestThreshold,
    samples: n,
    left: buildDecisionTree(leftX, leftY, maxDepth, minSamplesSplit, depth + 1),
    right: buildDecisionTree(rightX, rightY, maxDepth, minSamplesSplit, depth + 1),
  };
}

export function predictDecisionTree(tree: TreeNode, x: number[]): { prediction: number; probability: number } {
  if (tree.isLeaf) {
    return { prediction: tree.prediction ?? 0, probability: tree.probability ?? 0.5 };
  }

  if (x[tree.featureIndex!] <= tree.threshold!) {
    return predictDecisionTree(tree.left!, x);
  }
  return predictDecisionTree(tree.right!, x);
}

// Feature importance for decision tree (based on how often each feature is used for splits)
export function computeTreeFeatureImportance(tree: TreeNode, numFeatures: number): Record<number, number> {
  const importance: Record<number, number> = {};
  for (let i = 0; i < numFeatures; i++) importance[i] = 0;

  function traverse(node: TreeNode, depth: number) {
    if (node.isLeaf) return;
    if (node.featureIndex !== undefined) {
      importance[node.featureIndex] = (importance[node.featureIndex] || 0) + (node.samples || 0) / (depth + 1);
    }
    if (node.left) traverse(node.left, depth + 1);
    if (node.right) traverse(node.right, depth + 1);
  }

  traverse(tree, 0);
  return importance;
}

// ========================
// Random Forest (Ensemble of Decision Trees)
// ========================

export function buildRandomForest(
  X: number[][],
  y: number[],
  numTrees: number,
  maxDepth: number,
  minSamplesSplit: number
): TreeNode[] {
  const n = X.length;
  const numFeatures = X[0].length;
  const trees: TreeNode[] = [];

  for (let t = 0; t < numTrees; t++) {
    // Bootstrap sample (random with replacement)
    const sampleIndices = Array.from({ length: n }, () => Math.floor(Math.random() * n));
    const sampleX = sampleIndices.map((i) => X[i]);
    const sampleY = sampleIndices.map((i) => y[i]);

    // Random feature subsampling (√numFeatures per split) — done in tree building
    // We'll use a modified tree builder that only considers a subset of features
    const tree = buildDecisionTreeWithFeatureSubsampling(
      sampleX, sampleY, maxDepth, minSamplesSplit, numFeatures
    );
    trees.push(tree);
  }

  return trees;
}

export function buildDecisionTreeWithFeatureSubsampling(
  X: number[][],
  y: number[],
  maxDepth: number,
  minSamplesSplit: number,
  totalFeatures: number,
  depth = 0
): TreeNode {
  const n = y.length;
  const posCount = y.filter((l) => l === 1).length;
  const negCount = n - posCount;

  if (depth >= maxDepth || n < minSamplesSplit || posCount === 0 || negCount === 0) {
    return {
      isLeaf: true,
      prediction: posCount >= negCount ? 1 : 0,
      probability: n > 0 ? posCount / n : 0.5,
      samples: n,
    };
  }

  // Random feature subsampling: consider √totalFeatures features
  const numFeaturesToConsider = Math.max(2, Math.floor(Math.sqrt(totalFeatures)));
  const allFeatureIndices = Array.from({ length: X[0].length }, (_, i) => i);
  // Fisher-Yates shuffle and take first numFeaturesToConsider
  for (let i = allFeatureIndices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [allFeatureIndices[i], allFeatureIndices[j]] = [allFeatureIndices[j], allFeatureIndices[i]];
  }
  const featuresToConsider = allFeatureIndices.slice(0, numFeaturesToConsider);

  let bestGini = Infinity;
  let bestFeature = 0;
  let bestThreshold = 0;
  let bestLeftIdx: number[] = [];
  let bestRightIdx: number[] = [];

  for (const f of featuresToConsider) {
    const uniqueValues = [...new Set(X.map((xi) => xi[f]))].sort((a, b) => a - b);
    const step = Math.max(1, Math.floor(uniqueValues.length / 30));

    for (let v = 0; v < uniqueValues.length - 1; v += step) {
      const threshold = (uniqueValues[v] + uniqueValues[Math.min(v + step, uniqueValues.length - 1)]) / 2;

      const leftIdx: number[] = [];
      const rightIdx: number[] = [];

      for (let i = 0; i < n; i++) {
        if (X[i][f] <= threshold) leftIdx.push(i);
        else rightIdx.push(i);
      }

      if (leftIdx.length === 0 || rightIdx.length === 0) continue;

      const leftLabels = leftIdx.map((i) => y[i]);
      const rightLabels = rightIdx.map((i) => y[i]);

      const gini =
        (leftIdx.length / n) * giniImpurity(leftLabels) +
        (rightIdx.length / n) * giniImpurity(rightLabels);

      if (gini < bestGini) {
        bestGini = gini;
        bestFeature = f;
        bestThreshold = threshold;
        bestLeftIdx = leftIdx;
        bestRightIdx = rightIdx;
      }
    }
  }

  if (bestGini === Infinity || bestLeftIdx.length === 0 || bestRightIdx.length === 0) {
    return {
      isLeaf: true,
      prediction: posCount >= negCount ? 1 : 0,
      probability: n > 0 ? posCount / n : 0.5,
      samples: n,
    };
  }

  return {
    isLeaf: false,
    featureIndex: bestFeature,
    threshold: bestThreshold,
    samples: n,
    left: buildDecisionTreeWithFeatureSubsampling(
      bestLeftIdx.map((i) => X[i]), bestLeftIdx.map((i) => y[i]),
      maxDepth, minSamplesSplit, totalFeatures, depth + 1
    ),
    right: buildDecisionTreeWithFeatureSubsampling(
      bestRightIdx.map((i) => X[i]), bestRightIdx.map((i) => y[i]),
      maxDepth, minSamplesSplit, totalFeatures, depth + 1
    ),
  };
}

export function predictRandomForest(trees: TreeNode[], x: number[]): { prediction: number; probability: number } {
  const results = trees.map((tree) => predictDecisionTree(tree, x));
  const avgProb = results.reduce((sum, r) => sum + r.probability, 0) / results.length;
  return { prediction: avgProb >= 0.5 ? 1 : 0, probability: avgProb };
}

// ========================
// Evaluation Metrics
// ========================

export function computeConfusionMatrix(actual: number[], predicted: number[]): ConfusionMatrix {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] === 1 && predicted[i] === 1) tp++;
    else if (actual[i] === 0 && predicted[i] === 1) fp++;
    else if (actual[i] === 0 && predicted[i] === 0) tn++;
    else fn++;
  }
  return { tp, fp, tn, fn };
}

export function computeAUC(actual: number[], probabilities: number[]): number {
  // Simple trapezoidal AUC approximation
  const pairs = actual.map((a, i) => ({ actual: a, prob: probabilities[i] }));
  pairs.sort((a, b) => b.prob - a.prob);

  let tp = 0, fp = 0;
  const totalPos = actual.filter((a) => a === 1).length;
  const totalNeg = actual.filter((a) => a === 0).length;

  if (totalPos === 0 || totalNeg === 0) return 0.5;

  let auc = 0;
  let prevFpr = 0;
  let prevTpr = 0;

  for (const pair of pairs) {
    if (pair.actual === 1) tp++;
    else fp++;

    const tpr = tp / totalPos;
    const fpr = fp / totalNeg;

    auc += (fpr - prevFpr) * (tpr + prevTpr) / 2;
    prevFpr = fpr;
    prevTpr = tpr;
  }

  return auc;
}

export function evaluateModel(actual: number[], predicted: number[], probabilities: number[]): ModelMetrics {
  const cm = computeConfusionMatrix(actual, predicted);
  const accuracy = (cm.tp + cm.tn) / (cm.tp + cm.tn + cm.fp + cm.fn);
  const precision = cm.tp + cm.fp > 0 ? cm.tp / (cm.tp + cm.fp) : 0;
  const recall = cm.tp + cm.fn > 0 ? cm.tp / (cm.tp + cm.fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const auc = computeAUC(actual, probabilities);

  return { accuracy, precision, recall, f1, confusionMatrix: cm, auc };
}

// ========================
// Full Pipeline
// ========================
