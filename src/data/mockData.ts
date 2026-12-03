import { MockFile, TreeGroup } from "../types";

export const MOCK_FILES: Record<string, MockFile> = {
  "MSMS-L03 旋转矩阵.md": {
    type: "md",
    previewKind: "msms03",
    src: `# L03 旋转矩阵

旋转矩阵满足 $R^\\top R = I$，且 $\\det R = 1$。

$$
R_z(\\theta)=\\begin{bmatrix}\\cos\\theta & -\\sin\\theta & 0\\\\ \\sin\\theta & \\cos\\theta & 0\\\\ 0&0&1\\end{bmatrix}
$$

> [!note] 老师强调
> 先判断手性，再写矩阵。

> [!warning] 易错点
> 转置和求逆只在正交矩阵时相等。

| 性质 | 是否成立 |
|---|---|
| 正交 | ✅ |
| 可交换 | ❌ |

相关笔记：[[MSMS-L04 欧拉角]]、[[不存在的笔记]]

![[frame.png]]

\`\`\`matlab
R = [cos(t) -sin(t); sin(t) cos(t)];  % 二维旋转
disp(det(R))
\`\`\``,
  },
  "MSMS-L04 欧拉角.md": {
    type: "md",
    previewKind: "msms04",
    src: `# L04 欧拉角

ZYX 欧拉角：$R = R_z(\\psi)R_y(\\theta)R_x(\\phi)$

> [!tip] 记法
> 从右往左读，就是绕"新"轴转的顺序。

返回：[[MSMS-L03 旋转矩阵]]`,
  },
  "readme.txt": {
    type: "txt",
    src: "这是一个纯文本文件。\n纯文本只有源码模式，没有预览。",
  },
  "plot_bode.py": {
    type: "code",
    previewKind: "plot_bode",
    src: `import numpy as np
# 画伯德图
w = np.logspace(-1, 2, 200)
print("done")`,
  },
  "L05 讲义.pdf": {
    type: "pdf",
    previewKind: "pdf",
  },
  "frame.png": {
    type: "img",
    previewKind: "img",
  },
};

export const MOCK_TREE: TreeGroup[] = [
  {
    folder: "MSMS",
    kids: [
      "MSMS-L03 旋转矩阵.md",
      "MSMS-L04 欧拉角.md",
      "L05 讲义.pdf",
      "frame.png",
    ],
  },
  {
    folder: "其他",
    kids: ["readme.txt", "plot_bode.py"],
  },
];
