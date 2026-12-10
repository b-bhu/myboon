fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    content = f.read()

idx = content.find("const actionSheet = (")
if idx != -1:
    count = 0
    end_idx = -1
    for i in range(idx + 20, len(content)):
        if content[i] == '(':
            count += 1
        elif content[i] == ')':
            if count == 0:
                end_idx = i
                break
            count -= 1
    print(content[idx:end_idx+2])
else:
    print("[-] actionSheet not found")
