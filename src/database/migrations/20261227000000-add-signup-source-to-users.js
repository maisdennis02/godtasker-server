// Where a new account came from: `signup_source` is what the browser saw on the
// first page (utm_source or the referring site), `heard_from` is the person's
// own answer. Both nullable; neither is ever sent back to clients.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('users', 'signup_source', {
      type: Sequelize.STRING,
      allowNull: true,
    });
    await queryInterface.addColumn('users', 'heard_from', {
      type: Sequelize.STRING,
      allowNull: true,
    });
  },

  down: async queryInterface => {
    await queryInterface.removeColumn('users', 'heard_from');
    await queryInterface.removeColumn('users', 'signup_source');
  },
};
