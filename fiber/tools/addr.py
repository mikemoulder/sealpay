# Convert a secp256k1-blake160 lock args to a CKB testnet full address (bech32m)
import sys
CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
def polymod(v):
    G=[0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3]; c=1
    for x in v:
        b=c>>25; c=((c&0x1ffffff)<<5)^x
        for i in range(5): c^=G[i] if (b>>i)&1 else 0
    return c
def hrp_expand(h): return [ord(x)>>5 for x in h]+[0]+[ord(x)&31 for x in h]
def convertbits(data,f,t):
    acc=bits=0; out=[]; maxv=(1<<t)-1
    for d in data:
        acc=(acc<<f)|d; bits+=f
        while bits>=t: bits-=t; out.append((acc>>bits)&maxv)
    if bits: out.append((acc<<(t-bits))&maxv)
    return out
def encode(hrp,payload):
    d=convertbits(payload,8,5); pm=polymod(hrp_expand(hrp)+d+[0]*6)^0x2bc830a3
    return hrp+"1"+"".join(CHARSET[x] for x in d+[(pm>>5*(5-i))&31 for i in range(6)])
code_hash=bytes.fromhex("9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8")
for a in sys.argv[1:]:
    print(encode("ckt", bytes([0])+code_hash+bytes([1])+bytes.fromhex(a.replace("0x",""))))
