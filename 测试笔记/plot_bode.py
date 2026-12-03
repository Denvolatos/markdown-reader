import numpy as np

# 生成对数频率点用于画伯德图
w = np.logspace(-1, 2, 200)
mag = 1.0 / np.sqrt(1.0 + w**2)
print(f"points={len(w)}, min_mag={mag.min():.4f}")
