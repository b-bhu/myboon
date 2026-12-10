fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    lines = f.readlines()

start_idx = -1
for i, line in enumerate(lines):
    if "const actionSheet = (" in line:
        start_idx = i
        break

if start_idx != -1:
    end_idx = -1
    count = 0
    for i in range(start_idx, len(lines)):
        count += lines[i].count('(')
        count -= lines[i].count(')')
        if count == 0:
            end_idx = i
            break
    print("".join(lines[start_idx:end_idx+1]))
else:
    print("[-] actionSheet not found")
