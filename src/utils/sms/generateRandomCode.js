// src/utils/RandomNoGenerator.js

export const generateSMSOtp = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};
