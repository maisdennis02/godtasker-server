// Anonymous count of sign-in, sign-up and password-reset attempts.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('auth_events', {
      id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
      },
      method: { type: Sequelize.STRING(24), allowNull: false },
      status: { type: Sequelize.INTEGER, allowNull: false },
      client: { type: Sequelize.STRING(16), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('auth_events', ['created_at']);
  },

  down: async queryInterface => {
    await queryInterface.dropTable('auth_events');
  },
};
