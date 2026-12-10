/** Damerau-Levenshtein distance, capped. Returns maxDist + 1 when the strings are farther apart. */
export function damerauLevenshtein(left, right, maxDist = 2) {
    if (left === right)
        return 0;
    if (Math.abs(left.length - right.length) > maxDist)
        return maxDist + 1;
    const rows = left.length + 1;
    const cols = right.length + 1;
    const matrix = Array.from({ length: rows }, () => Array.from({ length: cols }, () => 0));
    for (let i = 0; i < rows; i += 1)
        matrix[i][0] = i;
    for (let j = 0; j < cols; j += 1)
        matrix[0][j] = j;
    for (let i = 1; i < rows; i += 1) {
        let rowMin = maxDist + 1;
        for (let j = 1; j < cols; j += 1) {
            const cost = left[i - 1] === right[j - 1] ? 0 : 1;
            let value = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
                value = Math.min(value, matrix[i - 2][j - 2] + 1);
            }
            matrix[i][j] = value;
            if (value < rowMin)
                rowMin = value;
        }
        if (rowMin > maxDist)
            return maxDist + 1;
    }
    return matrix[left.length][right.length];
}
