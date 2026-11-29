# Each of the 33 instructions of the hardware, grouped by type (assembly mode example).
# Select a row of the program to see its path through the datapath.
# The comments give the value each instruction leaves.

# --- I-type: register = register op immediate ---
        addi  x5, x0, 12       # x5  = 12
        addi  x6, x0, -3       # x6  = -3
        slli  x7, x5, 2        # x7  = 48
        slti  x8, x6, 0        # x8  = 1    (-3 < 0)
        sltiu x9, x6, 5        # x9  = 0    (as unsigned, -3 is 0xFFFFFFFD: huge)
        xori  x10, x5, 5       # x10 = 9
        srli  x11, x6, 28      # x11 = 15   (zeros come in from the left)
        srai  x12, x6, 1       # x12 = -2   (copies of the sign bit come in)
        ori   x13, x5, 3       # x13 = 15
        andi  x14, x5, 4       # x14 = 4

# --- R-type: register = register op register ---
        add   x15, x5, x6      # x15 = 9
        sub   x16, x5, x6      # x16 = 15
        sll   x17, x5, x14     # x17 = 192  (12 << 4)
        slt   x18, x6, x5      # x18 = 1    (-3 < 12)
        sltu  x19, x6, x5      # x19 = 0    (0xFFFFFFFD < 12 is false)
        xor   x20, x5, x13     # x20 = 3
        srl   x21, x6, x14     # x21 = 268435455  (0x0FFFFFFF)
        sra   x22, x6, x14     # x22 = -1
        or    x23, x5, x6      # x23 = -3
        and   x24, x5, x6      # x24 = 12

# --- S-type: memory = register (little-endian) ---
        sw    x6, 0(x0)        # bytes 0..3 = FD FF FF FF
        sh    x5, 4(x0)        # bytes 4..5 = 0C 00
        sb    x13, 6(x0)       # byte  6    = 0F

# --- L-type: register = memory ---
        lw    x25, 0(x0)       # x25 = -3
        lh    x26, 0(x0)       # x26 = -3     (0xFFFD, sign-extended)
        lhu   x27, 0(x0)       # x27 = 65533  (0xFFFD, zero-extended)
        lb    x28, 0(x0)       # x28 = -3     (0xFD, sign-extended)
        lbu   x29, 6(x0)       # x29 = 15

# --- B-type: every branch is taken, so x30 is never set to 99 ---
        beq   x5, x5, b1       # 12 == 12
        addi  x30, x0, 99
b1:     bne   x5, x6, b2       # 12 != -3
        addi  x30, x0, 99
b2:     blt   x6, x5, b3       # -3 < 12
        addi  x30, x0, 99
b3:     bge   x5, x6, b4       # 12 >= -3
        addi  x30, x0, 99
b4:     bltu  x5, x6, b5       # 12 < 0xFFFFFFFD (unsigned)
        addi  x30, x0, 99
b5:     bgeu  x6, x5, halt     # 0xFFFFFFFD >= 12 (unsigned)
        addi  x30, x0, 99
halt:   beq   x0, x0, halt     # end of the program
