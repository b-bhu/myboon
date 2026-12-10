fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    lines = f.readlines()

start = 0
for i, line in enumerate(lines):
    if "<View style={styles.amountSection}>" in line:
        start = i
        break

if start > 0:
    print("".join(lines[start:start+80]))
else:
    print("[-] Could not find amountSection")
