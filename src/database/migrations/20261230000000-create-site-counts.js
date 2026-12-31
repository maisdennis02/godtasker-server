// Totals of the public website per day, page, source and event (a visit, a
// click on "sign up"…). Only sums: no cookie, IP or browser, nothing about a
// person. Written by POST /c, read by GET /stats/marketing.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('site_counts', {
      day: { type: Sequelize.DATEONLY, allowNull: false, primaryKey: true },
      page: { type: Sequelize.STRING(24), allowNull: false, primaryKey: true },
      source: { type: Sequelize.STRING(40), allowNull: false, primaryKey: true },
      event: { type: Sequelize.STRING(24), allowNull: false, primaryKey: true },
      total: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
    });
  },

  down: async queryInterface => {
    await queryInterface.dropTable('site_counts');
  },
};
