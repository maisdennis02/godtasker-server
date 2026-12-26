// Missions by link (lalatask.com/missao): a list of up to 10 errands someone
// sends to anyone, no account on either side. The recipient opens
// /m/<token>; the sender keeps a separate owner token (only its SHA-256 hash
// is stored here) to follow progress and edit. Rows expire 30 days after the
// last activity.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('mission_boards', {
      id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
      },
      token: {
        type: Sequelize.STRING(32),
        allowNull: false,
        unique: true,
      },
      owner_token_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
      },
      sender_name: {
        type: Sequelize.STRING(40),
        allowNull: false,
      },
      recipient_name: {
        type: Sequelize.STRING(40),
        allowNull: true,
      },
      missions: {
        type: Sequelize.JSONB,
        allowNull: false,
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
    });
    await queryInterface.addIndex('mission_boards', ['expires_at']);
  },

  down: async queryInterface => {
    await queryInterface.dropTable('mission_boards');
  },
};
