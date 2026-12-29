import { test } from "node:test";
import assert from "node:assert/strict";
import { money, parseAmount, parseDiscount, pct, roundDecimalString } from "../../src/lib/money";

test("formats exact decimal strings as dollars", () => {
  assert.equal(money("1234.5"), "$1,234.50");
  assert.equal(money("72.0000"), "$72.00");
  assert.equal(money("-10"), "-$10.00");
  assert.equal(money("86.4000", 4), "$86.4000");
  assert.equal(money("0.005"), "$0.01");
  assert.equal(money("-0.004"), "$0.00");
});

test("rounds half-up on the string, never through floating point", () => {
  assert.equal(roundDecimalString("1.005", 2), "1.01"); // 1.005 is 1.00499999… as a float
  assert.equal(roundDecimalString("123456789012.345", 2), "123456789012.35");
});

test("percentages drop trailing zeros", () => {
  assert.equal(pct("20.0000"), "20%");
  assert.equal(pct("12.5000"), "12.5%");
});

test("parses typed amounts", () => {
  assert.equal(parseAmount("$1,234.50"), "1234.50");
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount(""), null);
});

test("a typed discount is a number from 0 up to 100", () => {
  assert.equal(parseDiscount("12.5%"), "12.5");
  assert.equal(parseDiscount("0"), "0");
  assert.equal(parseDiscount("100"), null);
  assert.equal(parseDiscount("-5"), null);
  assert.equal(parseDiscount(""), null);
});
