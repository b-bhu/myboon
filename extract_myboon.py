import re
fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    content = f.read()

print("--- actionSheet 定义 ---")
idx = content.find("const actionSheet = (")
if idx != -1:
    print(content[idx:idx+1500])

print("\n--- MeteoraPositionReviewSheet 挂载点 ---")
idx = content.find("<MeteoraPositionReviewSheet")
if idx != -1:
    start = content.rfind("<", 0, idx)
    end = content.find("/>", idx) + 2
    print(content[max(0, start-200):min(len(content), end+200)])

print("\n--- 最终 return ---")
idx = content.find("return (", content.find("const actionSheet ="))
if idx != -1:
    print(content[idx:idx+1000])
